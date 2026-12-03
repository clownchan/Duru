import { useEffect, useMemo, useState } from 'react';
import { call, callMain } from '../api';
import { Field, Modal, Scale, useAction, useApp, useData } from './common';
import { addDays, kstDate, kstHour, kstTime, kstToEpoch, WEEKDAY_KO } from '../../domain/dates';
import { RECUR_LABEL, Recur, CalendarEvent, EditScope } from '../../domain/recurrence';
import { offsetLabel } from '../../domain/reminders';
import { FEB29_RULE } from '../../domain/anniversary';
import { MEAL_TAGS, SLOT_LABEL, SLOTS, MealSlot, Meal } from '../../domain/meals';
import { AVOID_TAGS, EQUIP_LABEL, EXP_LABEL, GOAL_LABEL, ExerciseItem, Profile, estimateMinutes, itemLabel, Goal, Experience, Equipment } from '../../domain/workout';
import { fmtKst, GameItem, SourceType } from '../../domain/games';

const todayStr = () => kstDate(Date.now());
const EVENT_OFFSETS = [0, 10, 30, 60, 1440];

// ---------- 일정 ----------
export function EventForm({ event, occDate, preset }: { event?: CalendarEvent; occDate?: string; preset?: Partial<CalendarEvent> }) {
  const { closeModal } = useApp();
  const act = useAction();
  const editing = !!event;
  const [f, setF] = useState(() => ({
    title: event?.title ?? preset?.title ?? '',
    date: occDate ?? event?.date ?? preset?.date ?? todayStr(),
    allDay: event ? event.time == null : preset?.time === null,
    time: event?.time ?? preset?.time ?? '19:00',
    recur: (event?.recur ?? 'none') as Recur,
    recurUntil: event?.recurUntil ?? '',
    remind: event?.remindOffsets ?? preset?.remindOffsets ?? [30],
    note: event?.note ?? preset?.note ?? '',
  }));
  const [scope, setScope] = useState<EditScope>('this');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const recurring = editing && event!.recur !== 'none';
  const save = async () => {
    const body = { title: f.title, time: f.allDay ? null : f.time, recur: f.recur, recurUntil: f.recur === 'none' ? null : f.recurUntil || null, remindOffsets: f.remind, note: f.note };
    const ok = editing
      ? await act(() => call('events.update', event!.id, occDate ?? event!.date, recurring ? scope : 'all', { ...body, date: f.date }), '일정을 수정했어요.')
      : await act(() => call('events.create', { ...body, date: f.date, durationMin: 60, gameItemId: preset?.gameItemId ?? null }), '일정을 추가했어요.');
    if (ok !== undefined) closeModal();
  };
  const del = async () => {
    const ok = await act(() => call('events.delete', event!.id, occDate ?? event!.date, recurring ? scope : 'all'), '일정을 삭제했어요.');
    if (ok !== undefined) closeModal();
  };
  return (
    <Modal title={editing ? '일정 편집' : '일정 추가'} onClose={closeModal} foot={<>
      {editing && <button className="btn danger" onClick={del}>삭제</button>}
      <span style={{ flex: 1 }} />
      <button className="btn" onClick={closeModal}>취소</button>
      <button className="btn primary" onClick={save}>저장</button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="제목"><input type="text" value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="예: 저녁 약속" /></Field>
        <div className="row">
          <Field label="날짜"><input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
          <Field label="시간"><input type="time" value={f.time} disabled={f.allDay} onChange={(e) => set({ time: e.target.value })} /></Field>
          <label className="row" style={{ marginTop: 14 }}><input type="checkbox" checked={f.allDay} onChange={(e) => set({ allDay: e.target.checked })} /> 종일</label>
        </div>
        <div className="row">
          <Field label="반복">
            <select value={f.recur} onChange={(e) => set({ recur: e.target.value as Recur })}>
              {(Object.keys(RECUR_LABEL) as Recur[]).map((r) => <option key={r} value={r}>{RECUR_LABEL[r]}</option>)}
            </select>
          </Field>
          {f.recur !== 'none' && <Field label="반복 종료(선택)"><input type="date" value={f.recurUntil} onChange={(e) => set({ recurUntil: e.target.value })} /></Field>}
        </div>
        {(f.recur === 'monthly' || f.recur === 'yearly') && <p className="hint">31일·2월 29일처럼 없는 날짜는 그 달의 마지막 날로 표시해요.</p>}
        <Field group label="알림" hint={f.allDay ? '종일 일정은 오전 9시 기준이에요.' : undefined}>
          <div className="radio-row">
            {EVENT_OFFSETS.map((o) => (
              <button type="button" key={o} className="chip" aria-pressed={f.remind.includes(o)} onClick={() => set({ remind: f.remind.includes(o) ? f.remind.filter((x) => x !== o) : [...f.remind, o].sort((a, b) => b - a) })}>{offsetLabel(o)}</button>
            ))}
          </div>
        </Field>
        <Field label="메모"><textarea value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        {recurring && (
          <Field group label="반복 일정 적용 범위">
            <div className="radio-row">
              {([['this', '이번 항목만'], ['following', '이번 항목과 이후'], ['all', '전체']] as const).map(([k, l]) => (
                <button type="button" key={k} className="chip" aria-pressed={scope === k} onClick={() => setScope(k)}>{l}</button>
              ))}
            </div>
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- 할 일 ----------
export function TodoForm({ todo, anniversaryId, preset }: { todo?: { id: string; title: string; done: boolean; dueDate: string | null; anniversaryId?: string | null }; anniversaryId?: string; preset?: { dueDate?: string } }) {
  const { closeModal } = useApp();
  const act = useAction();
  const [title, setTitle] = useState(todo?.title ?? '');
  const [due, setDue] = useState(todo?.dueDate ?? preset?.dueDate ?? '');
  const save = async () => {
    const r = await act(() => call('todos.save', { id: todo?.id, title, done: todo?.done ?? false, dueDate: due || null, anniversaryId: todo?.anniversaryId ?? anniversaryId ?? null }), '저장했어요.');
    if (r) closeModal();
  };
  return (
    <Modal title={todo ? '할 일 편집' : '할 일 추가'} onClose={closeModal} foot={<>
      {todo && <button className="btn danger" onClick={async () => { await act(() => call('todos.delete', todo.id)); closeModal(); }}>삭제</button>}
      <span style={{ flex: 1 }} />
      <button className="btn" onClick={closeModal}>취소</button>
      <button className="btn primary" onClick={save}>저장</button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="할 일"><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="기한(선택)" hint="기한 당일 오전 9시에 알려요."><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- 기념일 ----------
const ANNIV_OFFSETS = [30, 14, 7, 3, 1, 0];
export function AnnivForm({ anniv }: { anniv?: { id: string; title: string; month: number; day: number; offsetsDays: number[]; remindTime: string; note: string } }) {
  const { closeModal, openModal } = useApp();
  const act = useAction();
  const [f, setF] = useState({ title: anniv?.title ?? '', month: anniv?.month ?? 1, day: anniv?.day ?? 1, offsets: anniv?.offsetsDays ?? [7, 1, 0], time: anniv?.remindTime ?? '09:00', note: anniv?.note ?? '' });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    const id = await act(() => call('anniv.save', { id: anniv?.id, title: f.title, month: +f.month, day: +f.day, offsetsDays: f.offsets, remindTime: f.time, note: f.note }), '기념일을 저장했어요.');
    if (id) closeModal();
  };
  return (
    <Modal title={anniv ? '기념일 편집' : '기념일 추가'} onClose={closeModal} foot={<>
      {anniv && <button className="btn danger" onClick={async () => { await act(() => call('anniv.delete', anniv.id), '삭제했어요.'); closeModal(); }}>삭제</button>}
      {anniv && <button className="btn" onClick={() => openModal({ kind: 'todo', props: { anniversaryId: anniv.id } })}>준비할 일 추가</button>}
      <span style={{ flex: 1 }} />
      <button className="btn" onClick={closeModal}>취소</button>
      <button className="btn primary" onClick={save}>저장</button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="이름"><input type="text" value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="예: 지민 생일" /></Field>
        <div className="row">
          <Field label="월(양력)"><select value={f.month} onChange={(e) => set({ month: +e.target.value })}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}월</option>)}</select></Field>
          <Field label="일"><select value={f.day} onChange={(e) => set({ day: +e.target.value })}>{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}일</option>)}</select></Field>
          <Field label="알림 시각"><input type="time" value={f.time} onChange={(e) => set({ time: e.target.value })} /></Field>
        </div>
        <p className="hint">매년 양력 기준으로 반복해요. {FEB29_RULE}</p>
        <Field group label="알림 시점(여러 개 선택 가능)">
          <div className="radio-row">
            {ANNIV_OFFSETS.map((o) => (
              <button type="button" key={o} className="chip" aria-pressed={f.offsets.includes(o)} onClick={() => set({ offsets: f.offsets.includes(o) ? f.offsets.filter((x) => x !== o) : [...f.offsets, o] })}>{o === 0 ? '당일' : `${o}일 전`}</button>
            ))}
          </div>
        </Field>
        <Field label="메모"><textarea value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- 컨디션·체중 ----------
export function CheckinForm({ date: initialDate }: { date?: string }) {
  const { closeModal } = useApp();
  const act = useAction();
  const [date, setDate] = useState(initialDate ?? todayStr());
  const { data } = useData(() => call('body.range', date, date), [date]);
  const [f, setF] = useState({ weight: '', sleep: '', fatigue: null as number | null, mood: null as number | null, soreness: null as number | null, note: '' });
  useEffect(() => {
    if (!data) return;
    const c = data.checkins[0];
    setF({ weight: data.weights[0] ? String(data.weights[0].kg) : '', sleep: c?.sleepHours != null ? String(c.sleepHours) : '', fatigue: c?.fatigue ?? null, mood: c?.mood ?? null, soreness: c?.soreness ?? null, note: c?.note ?? '' });
  }, [data]);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    const r = await act(async () => {
      await call('body.setWeight', date, f.weight.trim() ? Number(f.weight) : null);
      if (f.sleep || f.fatigue != null || f.mood != null || f.soreness != null || f.note) {
        await call('body.setCheckin', { date, sleepHours: f.sleep ? Number(f.sleep) : null, fatigue: f.fatigue, mood: f.mood, soreness: f.soreness, note: f.note });
      }
      return true;
    }, '기록했어요. 수고했어요.');
    if (r) closeModal();
  };
  return (
    <Modal title="컨디션 기록" onClose={closeModal} foot={<><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save}>저장</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="row">
          <Field label="날짜"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="체중(kg, 선택)"><input type="number" step="0.1" value={f.weight} onChange={(e) => set({ weight: e.target.value })} /></Field>
          <Field label="수면(시간, 선택)"><input type="number" step="0.5" value={f.sleep} onChange={(e) => set({ sleep: e.target.value })} /></Field>
        </div>
        <Field group label="피로"><Scale name="피로" value={f.fatigue} onChange={(v) => set({ fatigue: v })} min={1} max={5} labels={{ 1: '1 가뿐', 3: '3 보통', 5: '5 매우 피곤' }} /></Field>
        <Field group label="기분"><Scale name="기분" value={f.mood} onChange={(v) => set({ mood: v })} min={1} max={5} labels={{ 1: '1 나쁨', 3: '3 보통', 5: '5 좋음' }} /></Field>
        <Field group label="근육통"><Scale name="근육통" value={f.soreness} onChange={(v) => set({ soreness: v })} min={0} max={3} labels={{ 0: '없음', 1: '약간', 2: '있음', 3: '심함' }} /></Field>
        <Field label="메모"><textarea value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <p className="hint">모든 항목은 선택이에요. 기록은 이 PC에만 저장돼요.</p>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- 식사 ----------
export function MealForm({ meal, date: d0, slot: s0, plan }: { meal?: Meal; date?: string; slot?: MealSlot; plan?: boolean }) {
  const { closeModal } = useApp();
  const act = useAction();
  const favs = useData(() => call('favorites.list'));
  const hour = kstHour(Date.now());
  const guessSlot: MealSlot = hour < 10 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 21 ? 'dinner' : 'snack';
  const [f, setF] = useState({ date: meal?.date ?? d0 ?? (plan ? addDays(todayStr(), 1) : todayStr()), slot: meal?.slot ?? s0 ?? guessSlot, name: meal?.name ?? '', portion: meal?.portion ?? '', tags: meal?.tags ?? [] as string[], skipped: meal?.skipped ?? false, fav: false });
  const [suggest, setSuggest] = useState<string[]>([]);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  useEffect(() => {
    const t = setTimeout(() => { if (f.name.trim()) call('meals.suggestTags', f.name).then(setSuggest); else setSuggest([]); }, 250);
    return () => clearTimeout(t);
  }, [f.name]);
  const toggleTag = (t: string) => set({ tags: f.tags.includes(t) ? f.tags.filter((x) => x !== t) : [...f.tags, t] });
  const save = async () => {
    const r = await act(async () => {
      if (plan) await call('mealPlans.save', { date: f.date, slot: f.slot, name: f.name, portion: f.portion });
      else await call('meals.save', { id: meal?.id, date: f.date, slot: f.slot, name: f.name, portion: f.portion, tags: f.tags, skipped: f.skipped });
      if (f.fav && f.name.trim()) await call('favorites.save', { name: f.name, slot: f.slot, tags: f.tags });
      return true;
    }, plan ? '식사 계획을 저장했어요.' : '식사를 기록했어요.');
    if (r) closeModal();
  };
  const pending = suggest.filter((t) => !f.tags.includes(t));
  return (
    <Modal title={plan ? '식사 계획' : meal ? '식사 기록 수정' : '식사 기록'} onClose={closeModal} foot={<>
      {meal && <button className="btn danger" onClick={async () => { await act(() => call('meals.delete', meal.id), '삭제했어요.'); closeModal(); }}>삭제</button>}
      <span style={{ flex: 1 }} />
      <button className="btn" onClick={closeModal}>취소</button>
      <button className="btn primary" onClick={save}>저장</button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="row">
          <Field label="날짜"><input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
          <Field group label="끼니">
            <div className="radio-row">{SLOTS.map((s) => <button type="button" key={s} className="chip" aria-pressed={f.slot === s} onClick={() => set({ slot: s })}>{SLOT_LABEL[s]}</button>)}</div>
          </Field>
        </div>
        {!plan && <label className="row" style={{ marginBottom: 10 }}><input type="checkbox" checked={f.skipped} onChange={(e) => set({ skipped: e.target.checked })} /> 이 끼니는 걸렀어요 (기록하지 않은 끼니는 거른 것으로 보지 않아요)</label>}
        {!f.skipped && <>
          <Field label="음식"><input type="text" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="예: 비빔밥" /></Field>
          {!!favs.data?.length && (
            <div className="field"><span>자주 먹는 메뉴</span>
              <div className="radio-row">{favs.data.map((m) => <button type="button" className="chip" key={m.id} onClick={() => set({ name: m.name, tags: m.tags, slot: (m.slot as MealSlot) ?? f.slot })}>{m.name}</button>)}</div>
            </div>
          )}
          <Field label="분량 메모(선택)"><input type="text" value={f.portion} onChange={(e) => set({ portion: e.target.value })} placeholder="예: 반 공기" /></Field>
          {!plan && <div className="field"><span>분류 태그(선택) · 피드백은 직접 고른 태그만 근거로 써요</span>
            <div className="radio-row">{MEAL_TAGS.map((t) => <button type="button" key={t.id} className="chip" aria-pressed={f.tags.includes(t.id)} onClick={() => toggleTag(t.id)}>{t.label}</button>)}</div>
            {pending.length > 0 && <span className="hint">제안: {pending.map((t) => <button type="button" key={t} className="chip navy" onClick={() => toggleTag(t)}>+ {MEAL_TAGS.find((x) => x.id === t)?.label}</button>)} (눌러서 확인해야 반영돼요)</span>}
          </div>}
          <label className="row"><input type="checkbox" checked={f.fav} onChange={(e) => set({ fav: e.target.checked })} /> 자주 먹는 메뉴로 저장</label>
        </>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- 알림 예약 ----------
export function ReminderForm({ title: t0, refKind, refId, at }: { title?: string; refKind?: string; refId?: string; at?: number }) {
  const { closeModal } = useApp();
  const act = useAction();
  const base = at ?? Date.now() + 3600000;
  const [title, setTitle] = useState(t0 ?? '');
  const [date, setDate] = useState(kstDate(base));
  const [time, setTime] = useState(kstTime(Math.ceil(base / 600000) * 600000));
  const save = async () => {
    const r = await act(() => call('reminders.custom.create', { title, at: kstToEpoch(date, time), refKind, refId }), `${date} ${time}에 알려 드릴게요.`);
    if (r) closeModal();
  };
  return (
    <Modal title="알림 예약" onClose={closeModal} foot={<><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save}>예약</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="내용"><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <div className="row">
          <Field label="날짜"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="시각(KST)"><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
        <p className="hint">앱이 실행 중(트레이 포함)일 때 알려요. 방해 금지 시간에는 앱 안 목록에 남겨요.</p>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- 운동 ----------
export function ItemsEditor({ items, onChange }: { items: ExerciseItem[]; onChange: (i: ExerciseItem[]) => void }) {
  const upd = (i: number, p: Partial<ExerciseItem>) => onChange(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div>
      <table className="records-table">
        <thead><tr><th>동작</th><th style={{ width: 70 }}>세트</th><th style={{ width: 80 }}>횟수</th><th style={{ width: 90 }}>시간(초)</th><th style={{ width: 40 }} /></tr></thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={i}>
              <td><input type="text" aria-label="동작 이름" value={it.name} onChange={(e) => upd(i, { name: e.target.value })} style={{ width: '100%' }} /></td>
              <td><input type="number" aria-label="세트" min={1} max={20} value={it.sets} onChange={(e) => upd(i, { sets: Math.max(1, +e.target.value) })} style={{ width: 60 }} /></td>
              <td><input type="number" aria-label="횟수" min={0} value={it.reps ?? ''} onChange={(e) => upd(i, { reps: e.target.value ? +e.target.value : null, seconds: e.target.value ? null : it.seconds })} style={{ width: 70 }} /></td>
              <td><input type="number" aria-label="시간(초)" min={0} value={it.seconds ?? ''} onChange={(e) => upd(i, { seconds: e.target.value ? +e.target.value : null, reps: e.target.value ? null : it.reps })} style={{ width: 80 }} /></td>
              <td><button type="button" className="btn ghost small" aria-label="동작 삭제" onClick={() => onChange(items.filter((_, j) => j !== i))}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="btn small mt" onClick={() => onChange([...items, { name: '', sets: 2, reps: 10, seconds: null }])}>+ 동작 추가</button>
      <span className="hint" style={{ marginLeft: 10 }}>예상 {estimateMinutes(items)}분</span>
    </div>
  );
}

export function RoutineForm({ routine, draft }: { routine?: { id: string; name: string; days: number[]; items: ExerciseItem[]; source: string; note: string; active: boolean }; draft?: { name: string; days: number[]; items: ExerciseItem[]; source: string; reasons?: string[]; excluded?: string[] } }) {
  const { closeModal, closeAllModals } = useApp();
  const act = useAction();
  const src = routine ?? draft;
  const [name, setName] = useState(src?.name ?? '');
  const [days, setDays] = useState<number[]>(src?.days ?? []);
  const [items, setItems] = useState<ExerciseItem[]>(src?.items ?? [{ name: '', sets: 3, reps: 10, seconds: null }]);
  const [note, setNote] = useState(routine?.note ?? '');
  const save = async () => {
    const r = await act(() => call('routines.save', { id: routine?.id, name, days: [...days].sort(), items, source: src?.source ?? 'custom', note, active: routine?.active ?? true }), draft ? '추천 루틴을 주간 계획에 적용했어요.' : '루틴을 저장했어요.');
    if (r) (draft ? closeAllModals : closeModal)();
  };
  return (
    <Modal wide title={draft ? '추천 루틴 검토 후 적용' : routine ? '루틴 편집' : '루틴 만들기'} onClose={closeModal} foot={<>
      {routine && <button className="btn danger" onClick={async () => { await act(() => call('routines.delete', routine.id), '삭제했어요.'); closeModal(); }}>삭제</button>}
      <span style={{ flex: 1 }} />
      <button className="btn" onClick={closeModal}>취소</button>
      <button className="btn primary" onClick={save}>{draft ? '편집한 내용으로 적용' : '저장'}</button>
    </>}>
      {draft?.reasons && (
        <div className="card">
          <strong>추천 이유</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{draft.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          {!!draft.excluded?.length && <><strong className="mt" style={{ display: 'block' }}>제외·대체한 동작</strong><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{draft.excluded.map((r, i) => <li key={i}>{r}</li>)}</ul></>}
          <p className="hint">일반적인 운동 계획 예시예요. 통증이 있으면 중단하고, 진단·재활이 필요하면 전문가와 상의하세요.</p>
        </div>
      )}
      <Field label="루틴 이름"><input type="text" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field group label="요일">
        <div className="radio-row">{WEEKDAY_KO.map((d, i) => <button type="button" key={i} className="chip" aria-pressed={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>{d}</button>)}</div>
      </Field>
      <ItemsEditor items={items} onChange={setItems} />
      <Field label="메모"><textarea value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

export function RecommendModal() {
  const { closeModal, openModal, navigate } = useApp();
  const { data } = useData(() => call('workout.recommend'));
  return (
    <Modal wide title="운동 추천" onClose={closeModal} foot={<button className="btn" onClick={closeModal}>닫기</button>}>
      {!data && <p>불러오는 중…</p>}
      {data && !data.ok && (
        <div>
          <p>추천하려면 프로필에 <strong>{data.missing.join(', ')}</strong>이(가) 필요해요.</p>
          <button className="btn primary" onClick={() => { closeModal(); navigate('settings'); }}>프로필 입력하러 가기</button>
        </div>
      )}
      {data && data.ok && data.recs.map((r) => (
        <div className="card" key={r.templateId}>
          <div className="card-head"><h4>{r.name}</h4><span className="spacer" /><span className="pill">약 {r.estMinutes}분</span></div>
          <ul className="card-sub" style={{ paddingLeft: 18 }}>{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <div className="card-sub">{r.items.map(itemLabel).join(' · ')}</div>
          {!!r.excluded.length && <div className="card-sub">제외·대체: {r.excluded.join(', ')}</div>}
          <div className="card-sub">제안 요일: {r.days.map((d) => WEEKDAY_KO[d]).join(', ') || '없음'}</div>
          <div className="card-actions"><button className="btn primary small" onClick={() => openModal({ kind: 'routine', props: { draft: { name: r.name, days: r.days, items: r.items, source: `template:${r.templateId}`, reasons: r.reasons, excluded: r.excluded } } })}>검토하고 편집하기</button></div>
        </div>
      ))}
    </Modal>
  );
}

export function SessionDoneForm({ id, name }: { id: string; name: string }) {
  const { closeModal } = useApp();
  const act = useAction();
  const [rpe, setRpe] = useState<number | null>(null);
  const save = async () => { await act(() => call('workout.sessionAdjust', id, 'done', { rpe }), '운동 완료! 수고했어요.'); closeModal(); };
  return (
    <Modal title={`${name} 완료`} onClose={closeModal} foot={<><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save}>완료로 기록</button></>}>
      <Field group label="체감 난이도(선택)" hint="1 아주 쉬움 · 5 적당 · 10 매우 힘듦"><Scale name="체감 난이도" value={rpe} onChange={setRpe} min={1} max={10} /></Field>
    </Modal>
  );
}

export function WorkoutDoneForm({ date, routineId, name }: { date: string; routineId: string; name: string }) {
  const { closeModal } = useApp();
  const act = useAction();
  const [rpe, setRpe] = useState<number | null>(null);
  const save = async () => {
    await act(() => call('workout.adjust', date, routineId, 'done', { rpe }), '운동 완료! 수고했어요.');
    closeModal();
  };
  return (
    <Modal title={`${name} 완료`} onClose={closeModal} foot={<><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save}>완료로 기록</button></>}>
      <Field group label="체감 난이도(선택)" hint="1 아주 쉬움 · 5 적당 · 10 매우 힘듦"><Scale name="체감 난이도" value={rpe} onChange={setRpe} min={1} max={10} /></Field>
    </Modal>
  );
}

// ---------- 프로필 ----------
export function ProfileEditor({ value, onChange }: { value: Profile; onChange: (p: Profile) => void }) {
  const set = (p: Partial<Profile>) => onChange({ ...value, ...p });
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <div>
      <div className="row">
        <Field label="키(cm, 선택)"><input type="number" value={value.heightCm ?? ''} onChange={(e) => set({ heightCm: e.target.value ? +e.target.value : null })} /></Field>
        <Field label="한 번에 쓸 수 있는 시간(분)"><input type="number" value={value.minutesPerSession ?? ''} onChange={(e) => set({ minutesPerSession: e.target.value ? +e.target.value : null })} /></Field>
      </div>
      <Field group label="목표"><div className="radio-row">{(Object.keys(GOAL_LABEL) as Goal[]).map((g) => <button type="button" key={g} className="chip" aria-pressed={value.goal === g} onClick={() => set({ goal: g })}>{GOAL_LABEL[g]}</button>)}</div></Field>
      <Field group label="운동 경험"><div className="radio-row">{(Object.keys(EXP_LABEL) as Experience[]).map((g) => <button type="button" key={g} className="chip" aria-pressed={value.experience === g} onClick={() => set({ experience: g })}>{EXP_LABEL[g]}</button>)}</div></Field>
      <Field group label="운동 가능한 요일"><div className="radio-row">{WEEKDAY_KO.map((d, i) => <button type="button" key={i} className="chip" aria-pressed={value.availableDays.includes(i)} onClick={() => set({ availableDays: toggle(value.availableDays, i).sort() })}>{d}</button>)}</div></Field>
      <Field group label="가진 장비"><div className="radio-row">{(Object.keys(EQUIP_LABEL) as Equipment[]).filter((e) => e !== 'none').map((e) => <button type="button" key={e} className="chip" aria-pressed={value.equipment.includes(e)} onClick={() => set({ equipment: toggle(value.equipment, e) })}>{EQUIP_LABEL[e]}</button>)}</div></Field>
      <Field group label="피하고 싶은 동작"><div className="radio-row">{AVOID_TAGS.map((a) => <button type="button" key={a.tag} className="chip" aria-pressed={value.avoidTags.includes(a.tag)} onClick={() => set({ avoidTags: toggle(value.avoidTags, a.tag) })}>{a.label}</button>)}</div></Field>
      <p className="hint">현재 체중은 컨디션 기록에서 날짜별로 남겨요. 체중은 경과를 보여주는 데만 쓰고 운동 강도나 식사량을 정하지 않아요.</p>
    </div>
  );
}

export function Onboarding() {
  const { closeModal } = useApp();
  const act = useAction();
  const s = useData(() => call('settings.get'));
  const [p, setP] = useState<Profile | null>(null);
  const [weight, setWeight] = useState('');
  const [morning, setMorning] = useState('08:00');
  const [evening, setEvening] = useState('21:00');
  useEffect(() => { if (s.data && !p) { setP(s.data.profile); setMorning(s.data.briefingMorning); setEvening(s.data.briefingEvening); } }, [s.data, p]);
  const finish = async () => {
    const r = await act(async () => {
      if (weight.trim()) await call('body.setWeight', todayStr(), Number(weight));
      await call('settings.update', { onboarded: true, profile: p!, briefingMorning: morning, briefingEvening: evening });
      return true;
    }, '준비 완료! 오늘부터 같이 챙길게요.');
    if (r) closeModal();
  };
  if (!p) return null;
  return (
    <Modal wide title="처음 설정 · 두루와 시작하기" onClose={finish} foot={<><span className="hint" style={{ flex: 1 }}>나중에 설정에서 바꿀 수 있어요. 모든 데이터는 이 PC에만 저장돼요.</span><button className="btn primary" onClick={finish}>시작하기</button></>}>
      <div className="row">
        <Field label="아침 브리핑 시각"><input type="time" value={morning} onChange={(e) => setMorning(e.target.value)} /></Field>
        <Field label="저녁 체크인 시각"><input type="time" value={evening} onChange={(e) => setEvening(e.target.value)} /></Field>
        <Field label="현재 체중(kg, 선택)"><input type="number" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} /></Field>
      </div>
      <ProfileEditor value={p} onChange={setP} />
    </Modal>
  );
}

// ---------- 게임 ----------
export function GameForm({ game }: { game?: { id: string; name: string; officialUrl: string; enabled: boolean } }) {
  const { closeModal } = useApp();
  const act = useAction();
  const [name, setName] = useState(game?.name ?? '');
  const [url, setUrl] = useState(game?.officialUrl ?? 'https://');
  const [enabled, setEnabled] = useState(game?.enabled ?? true);
  const save = async () => {
    const r = await act(() => call('games.save', { id: game?.id, name, officialUrl: url, enabled }), game ? '수정했어요.' : '관심 게임을 추가했어요. 지원 피드가 있으면 소스로 연결하세요.');
    if (r) closeModal();
  };
  return (
    <Modal title={game ? '관심 게임 수정' : '관심 게임 추가'} onClose={closeModal} foot={<>
      {game && <button className="btn danger" onClick={async () => { await act(() => call('games.delete', game.id), '삭제했어요.'); closeModal(); }}>삭제</button>}
      <span style={{ flex: 1 }} /><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save}>저장</button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="게임 이름"><input type="text" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="공식 링크" hint="한국 공식 채널을 우선해 주세요. 새 게임은 우선 링크 모드로 연결돼요."><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        <label className="row"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> 대시보드에 표시</label>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function SourceForm({ gameId, source }: { gameId: string; source?: { id: string; type: SourceType; url: string; enabled: boolean; note: string } }) {
  const { closeModal } = useApp();
  const act = useAction();
  const [type, setType] = useState<SourceType>(source?.type ?? 'rss');
  const [url, setUrl] = useState(source?.url ?? 'https://');
  const [enabled, setEnabled] = useState(source?.enabled ?? true);
  const save = async () => {
    const id = await act(() => call('sources.save', { id: source?.id, gameId, type, url, enabled, note: source?.note ?? '' }));
    if (!id) return;
    if (type !== 'link') {
      const r = await act(() => call('games.refresh', id));
      const res = r?.[0];
      if (res) act(async () => res, `연결 확인: ${res.message}`);
    }
    closeModal();
  };
  return (
    <Modal title={source ? '소스 수정' : '소스 추가'} onClose={closeModal} foot={<>
      {source && <button className="btn danger" onClick={async () => { await act(() => call('sources.delete', source.id), '삭제했어요.'); closeModal(); }}>삭제</button>}
      <span style={{ flex: 1 }} /><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save}>저장하고 연결 확인</button>
    </>}>
      <Field label="형식">
        <select value={type} onChange={(e) => setType(e.target.value as SourceType)}>
          <option value="rss">공개 RSS/Atom 피드 (자동)</option>
          <option value="link">링크 모드 (공식 페이지 열기·수동 등록)</option>
          <option value="html-er">이터널 리턴 새소식 목록 (전용 어댑터)</option>
          <option value="hoyo-json">HoYoverse 공식 소식 JSON (스타레일·젠레스 존 제로)</option>
          <option value="rendered">공식 공지 화면 읽기 (숨은 창으로 목록을 열어 제목·링크만 읽음)</option>
        </select>
      </Field>
      <Field label="주소"><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
      <label className="row"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> 사용</label>
      <p className="hint">공개 주소에 GET 요청만 보내요. 로그인·쿠키나 일정·건강 데이터는 함께 보내지 않아요.</p>
    </Modal>
  );
}

export function ManualNewsForm({ gameId }: { gameId?: string }) {
  const { closeModal } = useApp();
  const act = useAction();
  const games = useData(() => call('games.list'));
  const [g, setG] = useState(gameId ?? '');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [summary, setSummary] = useState('');
  const [end, setEnd] = useState('');
  useEffect(() => { if (!g && games.data?.[0]) setG(games.data[0].id); }, [games.data, g]);
  const save = async () => {
    const endsAt = end ? kstToEpoch(end.slice(0, 10), end.slice(11, 16)) : null;
    const r = await act(() => call('games.addManual', { gameId: g, title, url: url || null, summary, endsAt }), '소식을 등록했어요.');
    if (r) closeModal();
  };
  return (
    <Modal title="게임 소식 수동 등록" onClose={closeModal} foot={<><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save}>등록</button></>}>
      <Field label="게임"><select value={g} onChange={(e) => setG(e.target.value)}>{games.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="제목(원문 그대로)"><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="원문 링크"><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" /></Field>
      <Field label="메모(선택)"><textarea value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
      <Field label="종료 시각(KST, 원문에서 확인한 경우만)"><input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
    </Modal>
  );
}

export function GameToEventForm({ item }: { item: GameItem & { gameName: string } }) {
  const { closeModal } = useApp();
  const act = useAction();
  const target = item.endsAt ?? item.startsAt;
  const [title, setTitle] = useState(`${item.gameName} · ${item.title}`.slice(0, 80));
  const [date, setDate] = useState(target ? kstDate(target) : '');
  const [time, setTime] = useState(target ? kstTime(item.endsAt ? item.endsAt - 3600000 : target) : '');
  const [remind, setRemind] = useState<number[]>([60]);
  const save = async () => {
    const r = await act(() => call('games.toEvent', item.id, { title, date, time: time || null, remindOffsets: remind }), '일정에 등록했어요.');
    if (r) closeModal();
  };
  return (
    <Modal title="게임 소식 → 일정" onClose={closeModal} foot={<><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save} disabled={!date}>일정으로 등록</button></>}>
      <div className="card">
        <strong>원문에서 확인된 시각</strong>
        <div className="card-sub">
          {item.startsAt && <>시작 {fmtKst(item.startsAt)}<br /></>}
          {item.endsAt && <>종료 {fmtKst(item.endsAt)}<br /></>}
          {!item.startsAt && !item.endsAt && (item.timeText ? <>확정하지 못한 표현: “{item.timeText}” — 원문을 열어 날짜와 시간을 확인해 주세요.</> : '원문에 확인된 시각이 없어요. 날짜와 시간을 직접 입력해 주세요.')}
        </div>
      </div>
      <Field label="일정 제목"><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <div className="row">
        <Field label="날짜(확인 필요)"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="시간(KST)"><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      </div>
      {item.endsAt && <p className="hint">마감 1시간 전으로 미리 채웠어요. 원하는 시간으로 바꿔도 돼요.</p>}
      <Field group label="알림">
        <div className="radio-row">{EVENT_OFFSETS.map((o) => <button type="button" key={o} className="chip" aria-pressed={remind.includes(o)} onClick={() => setRemind(remind.includes(o) ? remind.filter((x) => x !== o) : [...remind, o])}>{offsetLabel(o)}</button>)}</div>
      </Field>
    </Modal>
  );
}

export function InboxModal({ items }: { items: { key: string; title: string; body: string; fireAt: number; status: string }[] }) {
  const { closeModal } = useApp();
  const act = useAction();
  const close = async () => { await act(() => call('reminders.markSeen', items.map((i) => i.key))); closeModal(); };
  return (
    <Modal title="놓친 알림" onClose={close} foot={<button className="btn primary" onClick={close}>모두 확인</button>}>
      <ul className="list">
        {items.map((i) => (
          <li key={i.key}><div className="grow"><strong>{i.title}</strong><div className="meta">{fmtKst(i.fireAt)} · {i.status === 'held' ? '방해 금지 중 보관' : '앱이 꺼져 있거나 절전 중이라 놓침'} {i.body && `· ${i.body}`}</div></div></li>
        ))}
      </ul>
    </Modal>
  );
}

import { FoodDbModal, FoodPicker, ManualFoodForm } from './dietForms';

export function useModalRenderer() {
  return useMemo(() => ({
    event: EventForm, todo: TodoForm, anniv: AnnivForm, checkin: CheckinForm, meal: MealForm, reminder: ReminderForm, routine: RoutineForm,
    recommend: RecommendModal, workoutDone: WorkoutDoneForm, onboarding: Onboarding, game: GameForm, source: SourceForm, manualNews: ManualNewsForm,
    gameToEvent: GameToEventForm, inbox: InboxModal, foodPick: FoodPicker, sessionDone: SessionDoneForm, manualFood: ManualFoodForm, foodDb: FoodDbModal,
  } as Record<string, (p: any) => JSX.Element | null>), []);
}

export { callMain };
