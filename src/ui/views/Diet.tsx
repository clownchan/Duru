import { useEffect, useState } from 'react';
import { call } from '../api';
import { Field, useAction, useApp, useData } from '../components/common';
import { FoodDbInfo, NutrientLine } from '../components/dietForms';
import { MenusTab } from './parts';
import { addDays, koreanDateLabel, kstDate, WEEKDAY_KO, weekday } from '../../domain/dates';
import { Meal, SLOT_LABEL, SLOTS } from '../../domain/meals';
import { ACTIVITY, Activity, AMDR, NutritionProfile, PACE, Pace, STATUS_TEXT } from '../../domain/nutrition';

type DietTab = 'day' | 'week' | 'goal' | 'db' | 'menus';
const TABS: [DietTab, string][] = [['day', '하루 기록'], ['week', '7일 추이'], ['goal', '목표·프로필'], ['db', '식품 DB'], ['menus', '자주 먹는 메뉴·계획']];

export function Diet({ tab, setTab }: { tab: string; setTab: (t: string) => void }) {
  const t = (TABS.some(([k]) => k === tab) ? tab : 'day') as DietTab;
  return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">식단</h1></header>
      <div className="tabs" role="tablist">
        {TABS.map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={t === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {t === 'day' && <DayTab goGoal={() => setTab('goal')} />}
      {t === 'week' && <WeekTab />}
      {t === 'goal' && <GoalTab />}
      {t === 'db' && <DbTab />}
      {t === 'menus' && <MenusTab />}
    </div>
  );
}

function mealUnknown(m: Meal) { return !m.nutrition || m.nutrition.kcal == null; }

/** 하루: 끼니별 기록 + 에너지 카드 */
function DayTab({ goGoal }: { goGoal: () => void }) {
  const { openModal } = useApp();
  const today = kstDate(Date.now());
  const [date, setDate] = useState(today);
  const day = useData(() => call('diet.day', date), [date]);
  const d = day.data;
  const openMeal = (m: Meal) => openModal(m.nutrition ? { kind: 'foodPick', props: { meal: m } } : { kind: 'meal', props: { meal: m } });
  return (
    <div className="diet-layout">
      <section aria-label="끼니별 기록">
        <div className="row" style={{ marginBottom: 10 }}>
          <button className="btn" onClick={() => setDate(addDays(date, -1))} aria-label="전날">‹</button>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="날짜" />
          <button className="btn" onClick={() => setDate(addDays(date, 1))} aria-label="다음 날">›</button>
          {date !== today && <button className="btn" onClick={() => setDate(today)}>오늘</button>}
          <strong style={{ marginLeft: 8 }}>{koreanDateLabel(date)}</strong>
          <span className="spacer" style={{ flex: 1 }} />
          <button className="btn primary" onClick={() => openModal({ kind: 'foodPick', props: { date } })}>+ 음식 추가 <span className="kbd">Ctrl+Shift+M</span></button>
        </div>
        {SLOTS.map((s) => {
          const ms = d?.meals.filter((m) => m.slot === s) ?? [];
          const kcal = ms.reduce((a, m) => a + (m.nutrition?.kcal ?? 0), 0);
          const unk = ms.filter((m) => !m.skipped && mealUnknown(m)).length;
          return (
            <div className="card meal-slot" key={s}>
              <div className="card-head">
                <h4>{SLOT_LABEL[s]}</h4>
                <span className="card-sub">{ms.length ? `${kcal ? `확인된 ${kcal}kcal` : ''}${unk ? `${kcal ? ' · ' : ''}정보 없음 ${unk}개` : ''}` : '기록 없음'}</span>
                <span className="spacer" />
                <button className="btn small" onClick={() => openModal({ kind: 'foodPick', props: { date, slot: s } })} aria-label={`${SLOT_LABEL[s]}에 음식 추가`}>+ 추가</button>
              </div>
              {ms.length > 0 && (
                <ul className="list">
                  {ms.map((m) => (
                    <li key={m.id}>
                      <div className="grow">
                        <div>{m.skipped ? <span className="chip">거름</span> : m.name} {m.portion && <span className="meta">{m.portion}</span>}</div>
                        {!m.skipped && (m.nutrition ? <div className="meta"><NutrientLine v={m.nutrition} compact /> · {m.nutrition.basisLabel} 기준 · {m.nutrition.sourceName}{m.nutrition.maker ? ` · ${m.nutrition.maker}` : ''}</div>
                          : <div className="meta"><span className="chip warn">영양 정보 없음</span> 이름만 기록됨</div>)}
                      </div>
                      <button className="btn ghost small" onClick={() => openMeal(m)} aria-label={`${m.name} 수정`}>수정</button>
                      {!m.skipped && !m.nutrition && <button className="btn ghost small" onClick={() => openModal({ kind: 'foodPick', props: { date: m.date, slot: m.slot, replaceId: m.id, name: m.name } })}>영양 넣기</button>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </section>
      <EnergyCard date={date} sum={d?.sum ?? null} unknownItems={d?.unknownItems ?? 0} goGoal={goGoal} />
    </div>
  );
}

function Bar({ value, min, max }: { value: number; min: number; max: number }) {
  const top = Math.max(max * 1.3, value * 1.05, 1);
  const pct = (x: number) => `${Math.min(100, (x / top) * 100)}%`;
  return (
    <div className="kbar" aria-hidden>
      <div className="band" style={{ left: pct(min), width: `calc(${pct(max)} - ${pct(min)})` }} />
      <div className="fill" style={{ width: pct(value) }} />
    </div>
  );
}

function EnergyCard({ date, sum, unknownItems, goGoal }: { date: string; sum: { totals: Record<string, number>; unknown: Record<string, number>; items: number } | null; unknownItems: number; goGoal: () => void }) {
  const e = useData(() => call('diet.energy'));
  const x = e.data;
  const t = x?.target ?? null;
  const total = sum?.totals.kcal ?? 0;
  const status = t && sum && sum.items > 0 ? (total < t.min ? 'below' : total > t.max ? 'above' : 'within') : null;
  return (
    <aside className="card energy" aria-label="열량">
      <h4>{date === kstDate(Date.now()) ? '오늘' : koreanDateLabel(date)} 열량</h4>
      <dl className="energy-rows">
        <div className="er"><dt>추정 기초대사량<small>계산값 · 가만히 있어도 쓰는 에너지</small></dt><dd>{x?.estimate.bmr != null ? `${x.estimate.bmr.toLocaleString()} kcal` : '—'}</dd></div>
        <div className="er"><dt>추정 유지 필요량<small>계산값 · 체중을 유지하는 데 필요한 양(±10%)</small></dt><dd>{x?.estimate.maintenanceRange ? `${x.estimate.maintenanceRange[0].toLocaleString()}~${x.estimate.maintenanceRange[1].toLocaleString()} kcal` : '—'}</dd></div>
        <div className="er target"><dt>하루 섭취 목표 범위<small>{t ? (t.kind === 'user' ? '직접 정한 목표' : `추정에서 확정 · ${t.basisWeightKg ?? '?'}kg 기준`) : '아직 정하지 않음'}</small></dt><dd>{t ? `${t.min.toLocaleString()}~${t.max.toLocaleString()} kcal` : '—'}</dd></div>
        <div className="er today"><dt>확인된 합계<small>영양값이 있는 기록만 더함</small></dt><dd>{sum && sum.items ? `${total.toLocaleString()} kcal` : '기록 없음'}</dd></div>
      </dl>
      {t && sum && sum.items > 0 && <Bar value={total} min={t.min} max={t.max} />}
      {status && <p className={`status-line s-${status}`}><span className="sym">{status === 'below' ? '▽' : status === 'above' ? '▲' : '●'}</span> {STATUS_TEXT[status]}{unknownItems ? ' (확인된 값 기준)' : ''}</p>}
      {unknownItems > 0 && <p className="warn-text">영양값이 정보 없음인 기록 {unknownItems}개는 합계에 들어가지 않았어요. 실제 섭취는 더 많을 수 있어요.</p>}
      {sum && sum.items > 0 && <div className="mt"><NutrientLine v={sum.totals} macrosOnly /></div>}
      {x && !x.estimate.ok && (
        <p className="hint mt">{x.estimate.missing.length ? `추정에 필요한 정보가 없어요: ${x.estimate.missing.join(', ')}.` : x.estimate.hold}
          {' '}<button className="btn ghost small" onClick={goGoal}>입력하기</button></p>
      )}
      {x?.estimate.ok && x.estimate.hold && <p className="hint mt">자동 목표 보류: {x.estimate.hold}</p>}
      {x?.stale && <p className="notice mt">체중이 바뀌어 새 추정 목표가 있어요. 목표는 직접 갱신하기 전까지 그대로예요. <button className="btn ghost small" onClick={goGoal}>확인하기</button></p>}
      {!t && x?.estimate.ok && !x.estimate.hold && <p className="hint mt">목표를 정하면 범위 안·위·아래를 알려 드려요. <button className="btn ghost small" onClick={goGoal}>목표 정하기</button></p>}
    </aside>
  );
}

function WeekTab() {
  const today = kstDate(Date.now());
  const [end, setEnd] = useState(today);
  const w = useData(() => call('diet.week', end), [end]);
  const d = w.data;
  const o = d?.observation;
  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn" onClick={() => setEnd(addDays(end, -7))}>‹ 이전 7일</button>
        <span>{d ? `${d.from.slice(5).replace('-', '/')} ~ ${d.to.slice(5).replace('-', '/')}` : ''}</span>
        <button className="btn" onClick={() => setEnd(addDays(end, 7))} disabled={end >= today}>다음 7일 ›</button>
        <span className="hint">기록한 날 {d?.days.filter((x) => x.meals > 0).length ?? 0}일 · 영양값이 모두 확인된 날 {o?.completeDays ?? 0}일</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <caption className="sr-only">7일 열량과 탄수화물·단백질·지방</caption>
          <thead><tr><th scope="col">날짜</th><th scope="col">기록</th><th scope="col">열량(확인된 값)</th><th scope="col">탄수화물</th><th scope="col">단백질</th><th scope="col">지방</th><th scope="col">상태</th></tr></thead>
          <tbody>
            {d?.days.map((x) => (
              <tr key={x.date}>
                <th scope="row">{x.date.slice(5).replace('-', '/')} ({WEEKDAY_KO[weekday(x.date)]})</th>
                <td>{x.meals ? `${x.meals}개` : '없음'}{x.skipped ? ` · 거름 ${x.skipped}` : ''}</td>
                <td>{x.meals ? <><span className="num">{x.totals.kcal.toLocaleString()}</span>{d.target && <Bar value={x.totals.kcal} min={d.target.min} max={d.target.max} />}</> : '—'}</td>
                <td className="num">{x.meals ? `${x.totals.carb}g` : '—'}</td>
                <td className="num">{x.meals ? `${x.totals.protein}g` : '—'}</td>
                <td className="num">{x.meals ? `${x.totals.fat}g` : '—'}</td>
                <td>{!x.meals ? <span className="meta">기록 없음</span> : x.complete ? <span className="chip">모두 확인</span> : <span className="chip warn">정보 없음 {x.unknownItems}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d?.target && <p className="hint">막대의 옅은 띠가 목표 범위({d.target.min}~{d.target.max}kcal)예요.</p>}
      <div className="card mt">
        <h4>관찰과 제안</h4>
        {!o?.ready ? <p className="empty">영양값이 모두 확인된 날이 {o?.needDays ?? 3}일 이상 모이면 탄수화물·단백질·지방 비율을 살펴볼게요. (지금 {o?.completeDays ?? 0}일)</p> : <>
          <p>{o.observation}</p>
          <MacroBars pct={o.pct!} />
          <p><strong>제안:</strong> {o.suggestion ?? '세 영양소 모두 기준 범위 안이에요. 지금처럼 유지해도 좋아요.'}</p>
          <p className="hint">근거: {o.source} 확인된 날만 평균 냈어요.</p>
        </>}
      </div>
    </div>
  );
}

function MacroBars({ pct }: { pct: { carb: number; protein: number; fat: number } }) {
  const rows: ['carb' | 'protein' | 'fat', string][] = [['carb', '탄수화물'], ['protein', '단백질'], ['fat', '지방']];
  return (
    <div className="macro-bars">
      {rows.map(([k, l]) => {
        const [lo, hi] = AMDR[k];
        const inRange = pct[k] >= lo && pct[k] <= hi;
        return (
          <div key={k} className="mb-row">
            <span className="mb-l">{l}</span>
            <div className="mb-track" aria-hidden><div className="mb-band" style={{ left: `${lo}%`, width: `${hi - lo}%` }} /><div className="mb-mark" style={{ left: `${Math.min(pct[k], 100)}%` }} /></div>
            <span className="mb-v">{pct[k]}% <small>(기준 {lo}~{hi}%) {inRange ? '범위 안' : pct[k] < lo ? '낮음' : '높음'}</small></span>
          </div>
        );
      })}
    </div>
  );
}

function GoalTab() {
  const { openModal } = useApp();
  const act = useAction();
  const e = useData(() => call('diet.energy'));
  const x = e.data;
  const [p, setP] = useState<NutritionProfile | null>(null);
  const [custom, setCustom] = useState({ min: '', max: '' });
  useEffect(() => { if (x && !p) setP(x.profile); }, [x]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!x || !p) return <p>불러오는 중…</p>;
  const set = (patch: Partial<NutritionProfile>) => setP({ ...p, ...patch });
  const saveProfile = () => act(() => call('diet.setProfile', p), '프로필을 저장했어요. 목표는 확정하기 전까지 바뀌지 않아요.');
  const est = x.estimate;
  return (
    <div className="grid-2">
      <div>
        <h2 className="section-title">에너지 추정용 프로필</h2>
        <form onSubmit={(ev) => { ev.preventDefault(); saveProfile(); }}>
          <Field group label="성별(식의 상수에 쓰여요)"><div className="radio-row">{([['female', '여성'], ['male', '남성']] as const).map(([k, l]) => <button type="button" key={k} className="chip" aria-pressed={p.sex === k} onClick={() => set({ sex: k })}>{l}</button>)}</div></Field>
          <div className="row">
            <Field label="출생 연도"><input type="number" value={p.birthYear ?? ''} onChange={(ev) => set({ birthYear: ev.target.value ? Number(ev.target.value) : null })} placeholder="예: 1994" /></Field>
            <Field label="키(cm)"><input type="number" value={p.heightCm ?? ''} onChange={(ev) => set({ heightCm: ev.target.value ? Number(ev.target.value) : null })} /></Field>
          </div>
          <Field group label="평소 활동량"><div className="radio-row">{(Object.keys(ACTIVITY) as Activity[]).map((k) => <button type="button" key={k} className="chip" aria-pressed={p.activity === k} title={ACTIVITY[k].desc} onClick={() => set({ activity: k })}>{ACTIVITY[k].label}</button>)}</div></Field>
          <div className="row">
            <Field label="목표 체중(kg, 선택)" hint="비우면 지금 체중 유지로 계산해요."><input type="number" step="0.1" value={p.goalWeightKg ?? ''} onChange={(ev) => set({ goalWeightKg: ev.target.value ? Number(ev.target.value) : null })} /></Field>
            <Field group label="속도"><div className="radio-row">{(Object.keys(PACE) as Pace[]).map((k) => <button type="button" key={k} className="chip" aria-pressed={p.pace === k} onClick={() => set({ pace: k })}>{PACE[k].label}</button>)}</div></Field>
          </div>
          <label className="row"><input type="checkbox" checked={p.pregnantOrLactating} onChange={(ev) => set({ pregnantOrLactating: ev.target.checked })} /> 임신 또는 수유 중이에요(자동 목표를 만들지 않아요)</label>
          <p className="hint">현재 체중: {x.weight ? `${x.weight.kg}kg (${x.weight.date})` : '기록 없음'} <button type="button" className="btn ghost small" onClick={() => openModal({ kind: 'checkin' })}>체중 기록</button></p>
          <button className="btn primary" type="submit">프로필 저장</button>
        </form>
      </div>
      <div>
        <h2 className="section-title">추정 결과와 목표</h2>
        <div className="card">
          {est.missing.length > 0 && <p className="warn-text">빠진 정보: {est.missing.join(', ')}. 모두 넣으면 추정해 드려요.</p>}
          {est.ok && <dl className="energy-rows">
            <div className="er"><dt>추정 기초대사량</dt><dd>{est.bmr!.toLocaleString()} kcal</dd></div>
            <div className="er"><dt>추정 유지 필요량</dt><dd>{est.maintenance!.toLocaleString()} kcal <small>(±10%: {est.maintenanceRange![0]}~{est.maintenanceRange![1]})</small></dd></div>
            <div className="er"><dt>추정 목표 범위</dt><dd>{est.target ? `${est.target.min.toLocaleString()}~${est.target.max.toLocaleString()} kcal` : '보류'}{est.target && est.target.direction !== 'keep' ? <small> (하루 {est.target.dailyDelta > 0 ? '+' : ''}{est.target.dailyDelta}kcal)</small> : null}</dd></div>
          </dl>}
          {est.hold && <p className="notice">자동 목표 보류: {est.hold}</p>}
          <div className="card-actions">
            <button className="btn primary small" disabled={!est.target} onClick={() => act(() => call('diet.setTarget', { kind: 'auto' }), '추정 범위를 목표로 확정했어요.')}>이 추정 범위를 목표로 확정</button>
          </div>
          <hr />
          <p><strong>지금 목표:</strong> {x.target ? `${x.target.min}~${x.target.max}kcal · ${x.target.kind === 'user' ? '직접 정함' : `추정에서 확정(${x.target.basisWeightKg}kg 기준)`} · ${kstDate(x.target.setAt)}` : '없음'}</p>
          {x.stale && est.target && <p className="notice">체중이 바뀌어 지금 추정은 {est.target.min}~{est.target.max}kcal예요. 목표는 자동으로 바꾸지 않았어요. 바꾸려면 위의 ‘목표로 확정’을 눌러 주세요.</p>}
          <form className="row" onSubmit={(ev) => { ev.preventDefault(); act(() => call('diet.setTarget', { kind: 'user', min: Number(custom.min), max: Number(custom.max) }), '직접 정한 목표를 저장했어요.'); }}>
            <Field label="직접 목표 최소(kcal)"><input type="number" value={custom.min} onChange={(ev) => setCustom({ ...custom, min: ev.target.value })} /></Field>
            <Field label="최대(kcal)"><input type="number" value={custom.max} onChange={(ev) => setCustom({ ...custom, max: ev.target.value })} /></Field>
            <button className="btn small" type="submit" style={{ alignSelf: 'flex-end', marginBottom: 12 }}>직접 목표 저장</button>
          </form>
          {x.target && <button className="btn ghost small" onClick={() => act(() => call('diet.setTarget', null), '목표를 지웠어요.')}>목표 지우기</button>}
        </div>
        <details className="sources">
          <summary>계산 방법과 근거</summary>
          <p>{x.sources.formula}</p>
          <p>{x.sources.activity}</p>
          <p>{x.sources.target}</p>
          <p>적용 범위: 19~80세 성인. 청소년, 임신·수유, 저체중으로 더 줄이는 목표, 하루 목표가 추정 기초대사량보다 낮아지는 경우에는 자동 목표를 만들지 않아요. 질환이 있거나 식이 치료 중이면 의료진의 목표를 직접 넣어 주세요.</p>
        </details>
      </div>
    </div>
  );
}

function DbTab() {
  const { openModal } = useApp();
  const act = useAction();
  const st = useData(() => call('foods.status'));
  const [q, setQ] = useState('');
  const manual = useData(() => (q.trim() ? call('foods.search', q) : call('foods.listManual')), [q]);
  return (
    <div className="grid-2">
      <div className="card">
        <FoodDbInfo status={st.data} />
        <div className="card-actions"><button className="btn primary" onClick={() => openModal({ kind: 'foodDb' })}>파일 가져오기</button></div>
      </div>
      <div>
        <h2 className="section-title">식품 찾아보기 <small className="meta">{q ? '' : '(직접 입력한 식품)'}</small><span className="spacer" /><button className="btn small" onClick={() => openModal({ kind: 'manualFood' })}>+ 직접 입력</button></h2>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름으로 찾기" aria-label="식품 찾아보기" style={{ width: '100%' }} />
        <ul className="list mt">
          {q && manual.data?.length === 0 && <li className="empty">결과가 없어요.</li>}
          {manual.data?.map((f) => (
            <li key={f.key}>
              <div className="grow"><div>{f.name} <span className="chip">{f.kind || (f.dataset === 'manual' ? '직접 입력' : '공식 자료')}</span>{[f.maker, f.origin].filter(Boolean).map((x) => <span key={x} className="meta"> {x}</span>)}</div>
                <div className="meta">{f.basisAmount ? `${f.basisAmount}${f.basisUnit ?? 'g'}당` : '기준량 정보 없음'} · <NutrientLine v={f} compact />{f.servingAmount ? ` · 1회 참고량 ${f.servingAmount}${f.basisUnit ?? 'g'}` : ''}</div></div>
              {f.dataset === 'manual' && <>
                <button className="btn ghost small" onClick={() => openModal({ kind: 'manualFood', props: { food: f } })}>수정</button>
                <button className="btn ghost small" onClick={() => act(() => call('foods.deleteManual', f.key), '지웠어요. 지난 기록의 값은 그대로예요.')}>삭제</button>
              </>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
