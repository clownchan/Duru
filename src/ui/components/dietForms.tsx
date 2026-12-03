import { useEffect, useMemo, useRef, useState } from 'react';
import { call, callMain } from '../api';
import { Field, Modal, useAction, useApp, useData } from './common';
import { kstDate, kstHour } from '../../domain/dates';
import { Meal, MealSlot, SLOT_LABEL, SLOTS } from '../../domain/meals';
import { AmountMode, amountFromInput, Food, makeSnapshot, NUTRIENTS, NutritionSnapshot, scaleNutrients, sumSnapshots, unitLabel } from '../../domain/nutrition';

type FoodRow = Food & { favorite?: boolean; sameCount?: number };

const fmt = (v: number | null, unit: string) => (v == null ? '정보 없음' : `${v}${unit}`);
export const OFFICIAL_LINKS = {
  dataGoKr: 'https://www.data.go.kr/data/15100070/standard.do',
  kfind: 'https://various.foodsafetykorea.go.kr/nutrient/',
};

/**
 * 저장된 기록을 다시 편집할 때: 기록 당시 저장한 기준량 값(0.4.0부터)이 있으면 그것으로, 없으면 기록 당시 값을 '먹은 양 기준'으로 보고 비례 환산한다.
 * 공식 DB가 갱신돼도 이 기록의 값은 바뀌지 않는다.
 */
function snapshotAsFood(s: NutritionSnapshot, dbFood: Food | null): Food {
  const b = s.basis;
  const servingAmount = s.servings && s.amount ? Math.round((s.amount / s.servings) * 10) / 10 : dbFood?.servingAmount ?? null;
  const totalAmount = s.totals && s.amount ? Math.round((s.amount / s.totals) * 10) / 10 : dbFood?.totalAmount ?? null;
  const base = b ? { basisAmount: b.amount, basisUnit: b.unit, kcal: b.kcal, carb: b.carb, protein: b.protein, fat: b.fat }
    : { basisAmount: s.amount, basisUnit: s.unit, kcal: s.kcal, carb: s.carb, protein: s.protein, fat: s.fat };
  return {
    key: s.foodKey ?? 'snapshot', dataset: s.source, code: s.code ?? '', name: s.foodName, maker: s.maker ?? '', category: '',
    basisLabel: s.basisLabel, ...base, servingLabel: s.servingLabel, servingAmount,
    sugar: null, sodium: null, sourceName: s.sourceName, dataDate: s.dataDate ?? '', kind: s.kind, origin: s.origin,
    totalLabel: dbFood?.totalLabel ?? '', totalAmount,
  };
}

export function NutrientLine({ v, compact, macrosOnly }: { v: Partial<Record<'kcal' | 'carb' | 'protein' | 'fat', number | null>>; compact?: boolean; macrosOnly?: boolean }) {
  return (
    <span className={`nutr-line${compact ? ' compact' : ''}`}>
      {NUTRIENTS.filter((n) => !macrosOnly || n.key !== 'kcal').map((n) => (
        <span key={n.key} className={v[n.key] == null ? 'unk' : ''}><b>{compact ? ({ kcal: '열량', carb: '탄수', protein: '단백', fat: '지방' } as const)[n.key] : n.label}</b> {fmt(v[n.key] ?? null, n.unit === 'kcal' ? 'kcal' : 'g')}</span>
      ))}
    </span>
  );
}

const kindLabel = (f: Food) => f.kind || (f.dataset === 'manual' ? '직접 입력' : '공식 자료');
const totalName = (f: Food) => (f.kind === '음식' ? '1인분(식품중량)' : '총내용량');
const u = (f: Food) => unitLabel(f.basisUnit);

/** 검색 결과 한 줄: 이름 · 구분 · 브랜드(있을 때) · 기준량과 그 열량 · 1회량/총내용량 */
function FoodItemMeta({ f }: { f: FoodRow }) {
  const extra = [
    f.servingAmount ? `1회 섭취참고량 ${f.servingAmount}${u(f)}` : '',
    f.totalAmount ? `${totalName(f)} ${f.totalAmount}${u(f)}` : '',
  ].filter(Boolean).join(' · ');
  return <>
    <span className="meta">
      <span className={`chip kind${f.kind === '가공식품' ? ' navy' : ''}`}>{kindLabel(f)}</span>
      {[f.maker, f.origin].filter(Boolean).join(' · ')}
      {f.sameCount && f.sameCount > 1 ? <span className="meta"> · 같은 값 {f.sameCount}건</span> : null}
    </span>
    <span className="meta">{f.basisAmount ? `${f.basisAmount}${u(f)}당` : '기준량 정보 없음'} {f.kcal != null ? `${f.kcal}kcal` : '열량 정보 없음'}{extra ? ` · ${extra}` : ''}</span>
  </>;
}

/**
 * 식품 검색(자동완성) → 양 입력 → 기록.
 * 100g·100mL 기준량, 1회 섭취참고량, 총내용량(음식은 식품중량)을 따로 보여 주고,
 * 중량·부피가 기준량과 같은 단위로 확인된 것만 배수 입력을 허용한다(임의 환산 없음).
 */
export function FoodPicker({ date: d0, slot: s0, meal, replaceId, name: n0 }: { date?: string; slot?: MealSlot; meal?: Meal; replaceId?: string; name?: string }) {
  const { closeModal, openModal } = useApp();
  const act = useAction();
  const hour = kstHour(Date.now());
  const guess: MealSlot = hour < 10 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 21 ? 'dinner' : 'snack';
  const [date, setDate] = useState(meal?.date ?? d0 ?? kstDate(Date.now()));
  const [slot, setSlot] = useState<MealSlot>(meal?.slot ?? s0 ?? guess);
  const [q, setQ] = useState(n0 ?? '');
  const [results, setResults] = useState<FoodRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [food, setFood] = useState<FoodRow | null>(null);
  const [fromSnapshot, setFromSnapshot] = useState(false);
  const [mode, setMode] = useState<AmountMode>('g');
  const [value, setValue] = useState('');
  const status = useData(() => call('foods.status'));
  const lists = useData(() => call('foods.lists'));
  const day = useData(() => call('diet.day', date), [date]);
  const amountRef = useRef<HTMLInputElement>(null);

  // 편집: 기록 당시 스냅샷으로 시작
  useEffect(() => {
    const s = meal?.nutrition;
    if (!s) return;
    (async () => {
      const db = s.foodKey ? await call('foods.get', s.foodKey) : null;
      setFood(snapshotAsFood(s, db));
      setFromSnapshot(true);
      const m: AmountMode = s.mode ?? (s.servings ? 'serving' : 'g');
      setMode(m);
      setValue(String(m === 'serving' ? s.servings : m === 'total' ? s.totals : s.amount ?? ''));
    })();
  }, [meal?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!q.trim()) { setResults(null); return; }
    let alive = true;
    const t = setTimeout(() => { setSearching(true); call('foods.search', q).then((r) => { if (alive) { setResults(r); setSearching(false); } }); }, 200);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);

  const pick = (f: FoodRow) => {
    setFood(f);
    setFromSnapshot(false);
    // 음식은 1인분(식품중량), 가공식품은 1회 섭취참고량 → 총내용량 순으로 시작. 둘 다 없으면 기준량만큼 g·mL로.
    if (f.kind === '음식' && f.totalAmount) { setMode('total'); setValue('1'); }
    else if (f.servingAmount) { setMode('serving'); setValue('1'); }
    else if (f.totalAmount) { setMode('total'); setValue('1'); }
    else { setMode('g'); setValue(f.basisAmount ? String(f.basisAmount) : '100'); }
    setTimeout(() => amountRef.current?.select(), 0);
  };
  const n = Number(value);
  const amount = food ? amountFromInput(food, mode, n) : null;
  const vals = food ? scaleNutrients(food, amount) : null;
  const unit = food ? u(food) : 'g';

  // 오늘(고른 날짜) 합계 미리 보기: 이 기록을 저장하면 어떻게 바뀌는지
  const editingId = meal?.id ?? replaceId;
  const preview = useMemo(() => {
    const d = day.data;
    if (!d) return null;
    const others = d.meals.filter((m) => !m.skipped && m.id !== editingId).map((m) => m.nutrition ?? null);
    const before = sumSnapshots(d.meals.filter((m) => !m.skipped).map((m) => m.nutrition ?? null)).totals.kcal;
    const after = vals ? sumSnapshots([...others, { ...vals } as NutritionSnapshot]).totals.kcal : null;
    return { before, after };
  }, [day.data, vals?.kcal, editingId]); // eslint-disable-line react-hooks/exhaustive-deps

  const switchMode = (m: AmountMode) => {
    if (!food || m === mode) return;
    const per = m === 'serving' ? food.servingAmount : m === 'total' ? food.totalAmount : 1;
    setMode(m);
    if (amount && per) setValue(String(Math.round((amount / per) * 100) / 100)); else setValue(m === 'g' ? String(food.basisAmount ?? 100) : '1');
  };

  const save = async () => {
    if (!food) return;
    if (!(amount && amount > 0)) { act(async () => { throw new Error('먹은 양을 입력해 주세요.'); }); return; }
    const fresh = makeSnapshot(food, mode, n);
    // 편집 중인 기록은 기록 당시 출처·기준값을 그대로 두고 양만 다시 계산한다.
    const snap: NutritionSnapshot = fromSnapshot && meal?.nutrition
      ? { ...meal.nutrition, ...fresh, source: meal.nutrition.source, foodKey: meal.nutrition.foodKey, sourceName: meal.nutrition.sourceName, basisLabel: meal.nutrition.basisLabel, basis: meal.nutrition.basis ?? fresh.basis }
      : fresh;
    const portion = mode === 'serving' ? `1회 섭취참고량 ${n}회분(${amount}${unit})` : mode === 'total' ? `${totalName(food)} ${n}개분(${amount}${unit})` : `${amount}${unit}`;
    const ok = await act(() => call('meals.save', { id: editingId, date, slot, name: food.name, portion, tags: meal?.tags ?? [], skipped: false, nutrition: snap }), meal ? '식사 기록을 고쳤어요.' : '식사를 기록했어요.');
    if (ok) closeModal();
  };
  const toggleFav = async (f: FoodRow) => {
    await act(() => call('foods.setFavorite', f.key, !f.favorite));
    lists.reload();
    if (results) setResults(results.map((r) => (r.key === f.key ? { ...r, favorite: !f.favorite } : r)));
    if (food?.key === f.key) setFood({ ...f, favorite: !f.favorite });
  };
  const empty = status.data && status.data.officialCount + status.data.manualCount === 0;
  const shown: { title: string; items: FoodRow[] }[] = results ? [{ title: `검색 결과 ${results.length}개${results.length >= 40 ? '(앞 40개)' : ''}`, items: results }]
    : [{ title: '즐겨찾기', items: lists.data?.favorites ?? [] }, { title: '최근 기록', items: lists.data?.recent ?? [] }].filter((x) => x.items.length);
  const modeBtn = (m: AmountMode, label: string, enabled: boolean, why?: string) => (
    <button type="button" className="chip" aria-pressed={mode === m} disabled={!enabled} title={!enabled ? why : undefined} onClick={() => switchMode(m)}>{label}</button>
  );

  return (
    <Modal wide title={meal ? '식사 기록 수정' : '음식 추가'} onClose={closeModal} foot={<>
      {meal && <button className="btn danger" onClick={async () => { await act(() => call('meals.delete', meal.id), '삭제했어요.'); closeModal(); }}>삭제</button>}
      <button className="btn ghost" onClick={() => { closeModal(); openModal({ kind: 'meal', props: { date, slot, meal: meal && !meal.nutrition ? meal : undefined } }); }}>이름만 기록(영양 정보 없음)</button>
      <span style={{ flex: 1 }} />
      <button className="btn" onClick={closeModal}>취소</button>
      <button className="btn primary" onClick={save} disabled={!food}>기록</button>
    </>}>
      <div className="row">
        <Field label="날짜"><input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field>
        <Field group label="끼니"><div className="radio-row">{SLOTS.map((s) => <button type="button" key={s} className="chip" aria-pressed={slot === s} onClick={() => setSlot(s)}>{SLOT_LABEL[s]}</button>)}</div></Field>
      </div>
      <div className="picker">
        <div className="picker-list">
          <Field label="식품 검색">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="예: 김치찌개, 컵라면, 농심 신라면" autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter' && results?.[0]) { e.preventDefault(); pick(results[0]); } }} />
          </Field>
          {empty && (
            <div className="notice">
              식품 DB가 아직 비어 있어요. 식약처 식품영양성분 DB 파일(음식 DB·가공식품 DB 엑셀)을 가져오면 검색할 수 있어요.
              <div className="row mt"><button className="btn small" onClick={() => { closeModal(); openModal({ kind: 'foodDb' }); }}>식품 DB 가져오기</button>
                <button className="btn small ghost" onClick={() => openModal({ kind: 'manualFood', props: { onSaved: pick, name: q } })}>직접 입력</button></div>
            </div>
          )}
          {searching && !results && <p className="hint">찾는 중…</p>}
          {shown.map((g) => (
            <div key={g.title}>
              <div className="picker-group">{g.title}</div>
              <ul className="picker-items" role="listbox" aria-label={g.title}>
                {g.items.map((f) => (
                  <li key={f.key} role="option" aria-selected={food?.key === f.key}>
                    <button type="button" className="picker-item" onClick={() => pick(f)}>
                      <span className="nm">{f.name}</span>
                      <FoodItemMeta f={f} />
                    </button>
                    <button type="button" className="star" aria-pressed={!!f.favorite} aria-label={`${f.name} 즐겨찾기`} onClick={() => toggleFav(f)}>{f.favorite ? '★' : '☆'}</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {results && results.length === 0 && <p className="empty">‘{q}’ 검색 결과가 없어요. <button className="btn small" onClick={() => openModal({ kind: 'manualFood', props: { onSaved: pick, name: q } })}>직접 입력</button></p>}
          {!empty && !results && <p className="hint">음식 이름이나 제품명을 입력하세요(브랜드와 함께 써도 돼요). 없으면 제품 라벨을 보고 <button className="btn ghost small" onClick={() => openModal({ kind: 'manualFood', props: { onSaved: pick, name: q } })}>직접 입력</button>할 수 있어요.</p>}
        </div>

        <div className="picker-detail" aria-live="polite">
          {!food ? <p className="empty">왼쪽에서 식품을 고르세요.</p> : <>
            <h3 className="picker-name">{food.name}</h3>
            <div className="meta"><span className={`chip${food.kind === '가공식품' ? ' navy' : ''}`}>{kindLabel(food)}</span>{[food.maker && `브랜드·업체 ${food.maker}`, food.origin].filter(Boolean).join(' · ')}</div>
            <dl className="basis">
              <dt>영양성분 기준</dt><dd>{food.basisAmount ? <strong>{food.basisAmount}{unit}당</strong> : '정보 없음'}</dd>
              <dt>1회 섭취참고량</dt><dd>{food.servingAmount ? `${food.servingAmount}${unit}` : food.servingLabel ? <span>{food.servingLabel} <span className="meta">(중량을 하나로 정할 수 없어 환산하지 않아요)</span></span> : '자료 없음'}</dd>
              <dt>{food.kind === '음식' ? '식품중량(1인분)' : '총내용량'}</dt><dd>{food.totalAmount ? `${food.totalAmount}${unit}` : food.totalLabel ? <span>{food.totalLabel} <span className="meta">(기준량과 단위가 달라 환산하지 않아요)</span></span> : '자료 없음'}</dd>
              <dt>출처</dt><dd>{food.sourceName}{food.dataDate ? ` · 자료 ${food.dataDate}` : ''}{food.code && food.dataset !== 'manual' ? <span className="meta"> · {food.code}</span> : null}</dd>
            </dl>
            <div className="card-sub">{food.basisAmount ? `${food.basisAmount}${unit}당` : '기준량'} 값: <NutrientLine v={food} compact /></div>
            <div className="amount-row">
              <div className="radio-row" role="group" aria-label="양 입력 방식">
                {modeBtn('g', unit === 'mL' ? 'mL로 입력' : 'g로 입력', !!food.basisAmount)}
                {modeBtn('serving', '1회 섭취참고량 배수', !!food.servingAmount, '1회 섭취참고량의 중량·부피가 확인되지 않았어요.')}
                {modeBtn('total', food.kind === '음식' ? '1인분(식품중량) 배수' : '총내용량(1개) 배수', !!food.totalAmount, '총내용량의 중량·부피가 확인되지 않았어요.')}
              </div>
              <label className="field amount">
                <span>{mode === 'g' ? `먹은 양(${unit})` : mode === 'serving' ? '몇 회분' : '몇 개분'}</span>
                <input ref={amountRef} type="number" inputMode="decimal" min="0" step={mode === 'g' ? 10 : 0.5} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
              </label>
              {mode !== 'g' && amount ? <span className="meta">= {amount}{unit}</span> : null}
            </div>
            <div className="total-box">
              <div className="meta">먹은 양 {amount ? `${amount}${unit}` : '—'} 기준</div>
              {vals && <NutrientLine v={vals} />}
              {!food.basisAmount && <div className="warn-text">기준량을 몰라 양에 맞춘 계산을 할 수 없어요. 값은 ‘정보 없음’으로 저장돼요.</div>}
              {vals && NUTRIENTS.some((x) => vals[x.key] == null) && food.basisAmount && <div className="hint">‘정보 없음’은 자료에 값이 없다는 뜻이에요. 0으로 계산하지 않아요.</div>}
              {preview && <div className="meta day-preview">{date === kstDate(Date.now()) ? '오늘' : date} 합계 열량: {preview.before.toLocaleString()}kcal → <strong>{preview.after == null ? '—' : `${preview.after.toLocaleString()}kcal`}</strong> (저장하면)</div>}
            </div>
          </>}
        </div>
      </div>
    </Modal>
  );
}

/** 직접 입력(제품 라벨). 비운 칸은 정보 없음. */
export function ManualFoodForm({ food, name: n0, onSaved }: { food?: Food; name?: string; onSaved?: (f: Food) => void }) {
  const { closeModal } = useApp();
  const act = useAction();
  const [f, setF] = useState({
    name: food?.name ?? n0 ?? '', maker: food?.maker ?? '', basisAmount: String(food?.basisAmount ?? 100), basisUnit: (food?.basisUnit ?? 'g') as 'g' | 'ml',
    servingAmount: food?.servingAmount != null ? String(food.servingAmount) : '', kcal: food?.kcal?.toString() ?? '', carb: food?.carb?.toString() ?? '', protein: food?.protein?.toString() ?? '', fat: food?.fat?.toString() ?? '', note: '제품 라벨',
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
  const save = async () => {
    const r = await act(() => call('foods.saveManual', { key: food?.key, name: f.name, maker: f.maker, basisAmount: Number(f.basisAmount), basisUnit: f.basisUnit, servingAmount: numOrNull(f.servingAmount), kcal: numOrNull(f.kcal), carb: numOrNull(f.carb), protein: numOrNull(f.protein), fat: numOrNull(f.fat), note: f.note }), '식품을 저장했어요.');
    if (r) { closeModal(); onSaved?.(r); }
  };
  return (
    <Modal title={food ? '직접 입력한 식품 수정' : '식품 직접 입력'} onClose={closeModal} foot={<><span style={{ flex: 1 }} /><button className="btn" onClick={closeModal}>취소</button><button className="btn primary" onClick={save}>저장</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <p className="hint">제품 포장의 영양정보 표를 보고 적어 주세요. 모르는 칸은 비워 두면 ‘정보 없음’으로 남아요(0으로 계산하지 않아요).</p>
        <div className="row">
          <Field label="식품 이름"><input type="text" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="제조사(선택)"><input type="text" value={f.maker} onChange={(e) => set({ maker: e.target.value })} /></Field>
        </div>
        <div className="row">
          <Field label="영양정보 기준량"><input type="number" min="1" value={f.basisAmount} onChange={(e) => set({ basisAmount: e.target.value })} /></Field>
          <Field group label="단위"><div className="radio-row">{(['g', 'ml'] as const).map((u) => <button type="button" key={u} className="chip" aria-pressed={f.basisUnit === u} onClick={() => set({ basisUnit: u })}>{u}</button>)}</div></Field>
          <Field label={`1회 섭취량(${f.basisUnit}, 선택)`}><input type="number" min="0" value={f.servingAmount} onChange={(e) => set({ servingAmount: e.target.value })} /></Field>
        </div>
        <div className="row">
          <Field label="열량(kcal)"><input type="number" min="0" value={f.kcal} onChange={(e) => set({ kcal: e.target.value })} /></Field>
          <Field label="탄수화물(g)"><input type="number" min="0" step="0.1" value={f.carb} onChange={(e) => set({ carb: e.target.value })} /></Field>
          <Field label="단백질(g)"><input type="number" min="0" step="0.1" value={f.protein} onChange={(e) => set({ protein: e.target.value })} /></Field>
          <Field label="지방(g)"><input type="number" min="0" step="0.1" value={f.fat} onChange={(e) => set({ fat: e.target.value })} /></Field>
        </div>
        <Field label="출처 메모"><input type="text" value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

type CatalogInfo = { kindCode: string; kind: string; fileName: string; importedAt: number; rows: number; imported: number; skipped: number; reasons: Record<string, number>; baseDate: string; count: number };
type FoodStatus = { officialCount: number; legacyCount?: number; manualCount: number; foodDb: { fileName: string; importedAt: number; count: number; dataDate: string } | null; catalog?: CatalogInfo[] };
type ImportProgress = { running: boolean; fileName: string; index: number; files: number; ratio: number; rows: number; error: string | null };
type KindReport = { kindCode: string; kind: string; rows: number; imported: number; skipped: number; reasons: Record<string, number>; before: number };

const kst = (ms: number) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

/** 식약처 식품 DB 가져오기: 파일을 고르면 이 PC 안에서 읽어 검색 DB를 만든다. 진행률을 보여 준다. */
export function FoodDbModal() {
  const { closeModal } = useApp();
  const act = useAction();
  const st = useData(() => call('foods.status'));
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<ImportProgress | null>(null);
  const [done, setDone] = useState<KindReport[] | null>(null);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => { callMain<ImportProgress>('foodImport.status').then(setProg).catch(() => {}); }, 400);
    return () => clearInterval(t);
  }, [busy]);
  const run = async () => {
    setBusy(true); setDone(null); setProg(null);
    const r = await act(() => callMain<{ catalog: { fileName: string; kinds: KindReport[] }[]; legacy: { fileName: string; count: number; skipped: number }[] } | null>('foods.importFile'));
    setBusy(false);
    st.reload();
    if (!r) return;
    const kinds = r.catalog.flatMap((x) => x.kinds);
    setDone(kinds);
    const parts = [...kinds.map((k) => `${k.kind} ${k.imported.toLocaleString()}개`), ...r.legacy.map((l) => `${l.fileName} ${l.count.toLocaleString()}개`)];
    const skipped = kinds.reduce((a, k) => a + k.skipped, 0) + r.legacy.reduce((a, l) => a + l.skipped, 0);
    act(async () => r, `식품 ${parts.join(', ')}를 가져왔어요${skipped ? ` (건너뜀 ${skipped}행)` : ''}.`);
  };
  return (
    <Modal title="식품 DB" onClose={closeModal} foot={<><span style={{ flex: 1 }} /><button className="btn" onClick={closeModal}>닫기</button><button className="btn primary" onClick={run} disabled={busy}>{busy ? '가져오는 중…' : '파일 가져오기'}</button></>}>
      {busy && (
        <div className="notice" role="status">
          {prog?.fileName ? <>‘{prog.fileName}’ 읽는 중{prog.files > 1 ? ` (${prog.index + 1}/${prog.files})` : ''} · {Math.round((prog.ratio ?? 0) * 100)}% · {prog.rows.toLocaleString()}행</> : '파일을 고르는 중…'}
          <div className="progress"><span style={{ width: `${Math.round((prog?.ratio ?? 0) * 100)}%` }} /></div>
          <div className="hint">가공식품 DB(30만 건 이상)는 1~2분쯤 걸려요. 끝날 때까지 지금 식품 DB로 계속 검색할 수 있어요.</div>
        </div>
      )}
      {done && done.length > 0 && (
        <div className="notice">
          <strong>가져온 결과</strong>
          <ul className="plain">
            {done.map((k) => <li key={k.kindCode}>{k.kind}: 파일 {k.rows.toLocaleString()}행 → {k.imported.toLocaleString()}개 저장{k.before ? ` (이전 ${k.before.toLocaleString()}개를 대체)` : ''}{k.skipped ? ` · 건너뜀 ${k.skipped}행(${Object.entries(k.reasons).map(([r, c]) => `${r} ${c}`).join(', ')})` : ' · 건너뛴 행 없음'}</li>)}
          </ul>
        </div>
      )}
      <FoodDbInfo status={st.data} />
    </Modal>
  );
}

export function FoodDbInfo({ status }: { status: FoodStatus | null }) {
  const db = status?.foodDb;
  const cat = status?.catalog ?? [];
  return (
    <div>
      <p><strong>현재 상태:</strong> {status ? (status.officialCount ? `공식 식품 ${status.officialCount.toLocaleString()}개` : '공식 식품 없음') : '…'} · 직접 입력 {status?.manualCount ?? 0}개</p>
      {cat.length > 0 && (
        <ul className="plain meta">
          {cat.map((c) => <li key={c.kindCode}><strong>{c.kind}</strong> {c.count.toLocaleString()}개 · 파일 {c.fileName} · 가져온 시각 {kst(c.importedAt)} KST{c.baseDate ? ` · 자료 기준일 ${c.baseDate}` : ''}{c.skipped ? ` · 건너뜀 ${c.skipped}행` : ''}</li>)}
        </ul>
      )}
      {db && <p className="meta">이전 방식(CSV) 파일 {db.fileName} · {db.count.toLocaleString()}개 · 가져온 시각 {kst(db.importedAt)} KST</p>}
      <ol className="steps">
        <li>식품의약품안전처 <strong>식품영양성분 데이터베이스</strong>에서 <strong>음식 DB</strong>와 <strong>가공식품 DB</strong> 엑셀(.xlsx) 파일을 내려받아요.
          <div className="row mt"><button className="btn small" onClick={() => callMain('app.openExternal', OFFICIAL_LINKS.kfind)}>식품영양성분 DB 열기</button></div>
        </li>
        <li>‘파일 가져오기’에서 두 파일을 함께(또는 하나씩) 고르면 이 PC 안에 검색 DB를 만들어요. 인터넷 연결이나 API 키는 필요 없어요.</li>
        <li>새 버전 파일이 나오면 같은 방법으로 다시 가져오세요. 그 구분(음식 또는 가공식품)만 새 파일 내용으로 통째로 바뀌어 중복이 생기지 않아요. 직접 입력한 식품과 지난 식사 기록·합계는 기록할 때 저장한 값 그대로예요.</li>
      </ol>
      <p className="hint">가져오다 실패하면(파일 손상, 다른 형식 등) 기존 검색 DB를 그대로 써요. 예전 CSV·JSON 표준데이터 파일도 고를 수 있어요.</p>
    </div>
  );
}
