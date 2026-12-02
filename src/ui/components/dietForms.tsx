import { useEffect, useMemo, useRef, useState } from 'react';
import { call, callMain } from '../api';
import { Field, Modal, useAction, useApp, useData } from './common';
import { kstDate, kstHour } from '../../domain/dates';
import { Meal, MealSlot, SLOT_LABEL, SLOTS } from '../../domain/meals';
import { amountFromInput, Food, makeSnapshot, NUTRIENTS, NutritionSnapshot, scaleNutrients } from '../../domain/nutrition';

type FoodRow = Food & { favorite?: boolean };

const fmt = (v: number | null, unit: string) => (v == null ? '미확인' : `${v}${unit}`);
export const OFFICIAL_LINKS = {
  dataGoKr: 'https://www.data.go.kr/data/15100070/standard.do',
  kfind: 'https://various.foodsafetykorea.go.kr/nutrient/',
};

/** 스냅샷만 남은 기록을 다시 편집할 때: 기록 당시 값을 '먹은 양 기준'으로 보고 비례 환산한다. */
function snapshotAsFood(s: NutritionSnapshot, dbFood: Food | null): Food {
  return {
    key: s.foodKey ?? 'snapshot', dataset: s.source, code: '', name: s.foodName, maker: '', category: '',
    basisLabel: s.amount ? `${s.amount}${s.unit ?? 'g'}` : '', basisAmount: s.amount, basisUnit: s.unit,
    servingLabel: s.servingLabel, servingAmount: dbFood?.servingAmount ?? (s.servings && s.amount ? s.amount / s.servings : null),
    kcal: s.kcal, carb: s.carb, protein: s.protein, fat: s.fat, sugar: null, sodium: null, sourceName: s.sourceName, dataDate: '',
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

/** 식품 검색 → 양 입력 → 기록. 기준량과 1회 참고량을 따로 보여 100g과 1회분을 헷갈리지 않게 한다. */
export function FoodPicker({ date: d0, slot: s0, meal, replaceId, name: n0 }: { date?: string; slot?: MealSlot; meal?: Meal; replaceId?: string; name?: string }) {
  const { closeModal, openModal } = useApp();
  const act = useAction();
  const hour = kstHour(Date.now());
  const guess: MealSlot = hour < 10 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 21 ? 'dinner' : 'snack';
  const [date, setDate] = useState(meal?.date ?? d0 ?? kstDate(Date.now()));
  const [slot, setSlot] = useState<MealSlot>(meal?.slot ?? s0 ?? guess);
  const [q, setQ] = useState(n0 ?? '');
  const [results, setResults] = useState<FoodRow[] | null>(null);
  const [food, setFood] = useState<FoodRow | null>(null);
  const [mode, setMode] = useState<'g' | 'serving'>('g');
  const [value, setValue] = useState('');
  const status = useData(() => call('foods.status'));
  const lists = useData(() => call('foods.lists'));
  const amountRef = useRef<HTMLInputElement>(null);

  // 편집: 기록 당시 스냅샷으로 시작
  useEffect(() => {
    const s = meal?.nutrition;
    if (!s) return;
    (async () => {
      const db = s.foodKey ? await call('foods.get', s.foodKey) : null;
      setFood(snapshotAsFood(s, db));
      if (s.servings) { setMode('serving'); setValue(String(s.servings)); } else { setMode('g'); setValue(s.amount ? String(s.amount) : ''); }
    })();
  }, [meal?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!q.trim()) { setResults(null); return; }
    const t = setTimeout(() => call('foods.search', q).then(setResults), 180);
    return () => clearTimeout(t);
  }, [q]);

  const pick = (f: FoodRow) => {
    setFood(f);
    if (f.servingAmount) { setMode('serving'); setValue('1'); } else { setMode('g'); setValue(f.basisAmount ? String(f.basisAmount) : '100'); }
    setTimeout(() => amountRef.current?.select(), 0);
  };
  const n = Number(value);
  const amount = food ? amountFromInput(food, mode, n) : null;
  const vals = food ? scaleNutrients(food, amount) : null;
  const unit = food?.basisUnit ?? 'g';

  const save = async () => {
    if (!food) return;
    if (!(amount && amount > 0)) { act(async () => { throw new Error('먹은 양을 입력해 주세요.'); }); return; }
    const snap = meal?.nutrition && food.key === (meal.nutrition.foodKey ?? 'snapshot') && !food.code
      ? { ...meal.nutrition, ...scaleNutrients(food, amount), amount, servings: mode === 'serving' ? n : null }
      : makeSnapshot(food, mode, n);
    const portion = mode === 'serving' ? `${n}회분(${amount}${unit})` : `${amount}${unit}`;
    const ok = await act(() => call('meals.save', { id: meal?.id ?? replaceId, date, slot, name: food.name, portion, tags: meal?.tags ?? [], skipped: false, nutrition: snap }), meal ? '식사 기록을 고쳤어요.' : '식사를 기록했어요.');
    if (ok) closeModal();
  };
  const toggleFav = async (f: FoodRow) => {
    await act(() => call('foods.setFavorite', f.key, !f.favorite));
    lists.reload();
    if (results) setResults(results.map((r) => (r.key === f.key ? { ...r, favorite: !f.favorite } : r)));
    if (food?.key === f.key) setFood({ ...f, favorite: !f.favorite });
  };
  const empty = status.data && status.data.officialCount + status.data.manualCount === 0;
  const shown: { title: string; items: FoodRow[] }[] = results ? [{ title: `검색 결과 ${results.length}개${results.length >= 30 ? '(앞 30개)' : ''}`, items: results }]
    : [{ title: '즐겨찾기', items: lists.data?.favorites ?? [] }, { title: '최근 기록', items: lists.data?.recent ?? [] }].filter((x) => x.items.length);

  return (
    <Modal wide title={meal ? '식사 기록 수정' : '음식 추가'} onClose={closeModal} foot={<>
      {meal && <button className="btn danger" onClick={async () => { await act(() => call('meals.delete', meal.id), '삭제했어요.'); closeModal(); }}>삭제</button>}
      <button className="btn ghost" onClick={() => { closeModal(); openModal({ kind: 'meal', props: { date, slot, meal: meal && !meal.nutrition ? meal : undefined } }); }}>이름만 기록(영양 미확인)</button>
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
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="예: 김치찌개, 두유" autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter' && results?.[0]) { e.preventDefault(); pick(results[0]); } }} />
          </Field>
          {empty && (
            <div className="notice">
              식품 DB가 아직 비어 있어요. 식약처 공식 파일을 가져오면 검색할 수 있어요.
              <div className="row mt"><button className="btn small" onClick={() => { closeModal(); openModal({ kind: 'foodDb' }); }}>식품 DB 가져오기</button>
                <button className="btn small ghost" onClick={() => openModal({ kind: 'manualFood', props: { onSaved: pick, name: q } })}>직접 입력</button></div>
            </div>
          )}
          {shown.map((g) => (
            <div key={g.title}>
              <div className="picker-group">{g.title}</div>
              <ul className="picker-items" role="listbox" aria-label={g.title}>
                {g.items.map((f) => (
                  <li key={f.key} role="option" aria-selected={food?.key === f.key}>
                    <button type="button" className="picker-item" onClick={() => pick(f)}>
                      <span className="nm">{f.name}</span>
                      <span className="meta">{[f.maker, f.category].filter(Boolean).join(' · ') || (f.dataset === 'manual' ? '직접 입력' : '')}</span>
                      <span className="meta">{f.basisAmount ? `${f.basisAmount}${f.basisUnit ?? 'g'}당` : '기준량 미확인'} {f.kcal != null ? `${f.kcal}kcal` : '열량 미확인'}{f.servingAmount ? ` · 1회 참고량 ${f.servingAmount}${f.basisUnit ?? 'g'}` : ''}</span>
                    </button>
                    <button type="button" className="star" aria-pressed={!!f.favorite} aria-label={`${f.name} 즐겨찾기`} onClick={() => toggleFav(f)}>{f.favorite ? '★' : '☆'}</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {results && results.length === 0 && <p className="empty">‘{q}’ 검색 결과가 없어요. <button className="btn small" onClick={() => openModal({ kind: 'manualFood', props: { onSaved: pick, name: q } })}>직접 입력</button></p>}
          {!empty && !results && <p className="hint">검색하거나, 제품 라벨을 보고 <button className="btn ghost small" onClick={() => openModal({ kind: 'manualFood', props: { onSaved: pick, name: q } })}>직접 입력</button>할 수 있어요.</p>}
        </div>

        <div className="picker-detail" aria-live="polite">
          {!food ? <p className="empty">왼쪽에서 식품을 고르세요.</p> : <>
            <h3 className="picker-name">{food.name}</h3>
            <dl className="basis">
              <dt>영양성분 기준</dt><dd>{food.basisAmount ? <strong>{food.basisAmount}{unit}당</strong> : '미확인'}{food.basisLabel && food.code ? <span className="meta"> (원문 ‘{food.basisLabel}’)</span> : null}</dd>
              <dt>1회 참고량</dt><dd>{food.servingAmount ? `${food.servingAmount}${unit}` : '자료 없음'}</dd>
              <dt>출처</dt><dd>{food.sourceName}{food.dataDate ? ` · ${food.dataDate}` : ''}</dd>
            </dl>
            <div className="card-sub">기준량 값: <NutrientLine v={food} compact /></div>
            <div className="amount-row">
              <div className="radio-row" role="group" aria-label="양 입력 방식">
                <button type="button" className="chip" aria-pressed={mode === 'g'} onClick={() => { if (mode !== 'g') { setMode('g'); if (amount) setValue(String(amount)); } }}>{unit === 'ml' ? 'ml' : 'g'}로 입력</button>
                <button type="button" className="chip" aria-pressed={mode === 'serving'} disabled={!food.servingAmount} onClick={() => { setMode('serving'); setValue(food.servingAmount && amount ? String(Math.round((amount / food.servingAmount) * 100) / 100) : '1'); }}>1회 참고량 배수</button>
              </div>
              <label className="field amount">
                <span>{mode === 'g' ? `먹은 양(${unit})` : '몇 회분'}</span>
                <input ref={amountRef} type="number" inputMode="decimal" min="0" step={mode === 'g' ? 10 : 0.5} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
              </label>
              {mode === 'serving' && amount ? <span className="meta">= {amount}{unit}</span> : null}
            </div>
            <div className="total-box">
              <div className="meta">먹은 양 {amount ? `${amount}${unit}` : '—'} 기준</div>
              {vals && <NutrientLine v={vals} />}
              {!food.basisAmount && <div className="warn-text">기준량을 몰라 양에 맞춘 계산을 할 수 없어요. 값은 미확인으로 저장돼요.</div>}
              {vals && NUTRIENTS.some((x) => vals[x.key] == null) && food.basisAmount && <div className="hint">‘미확인’은 자료에 값이 없다는 뜻이에요. 0으로 계산하지 않아요.</div>}
            </div>
          </>}
        </div>
      </div>
    </Modal>
  );
}

/** 직접 입력(제품 라벨). 비운 칸은 미확인. */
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
        <p className="hint">제품 포장의 영양정보 표를 보고 적어 주세요. 모르는 칸은 비워 두면 ‘미확인’으로 남아요(0으로 계산하지 않아요).</p>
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

/** 공식 식품 DB 가져오기 안내 */
export function FoodDbModal() {
  const { closeModal } = useApp();
  const act = useAction();
  const st = useData(() => call('foods.status'));
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const r = await act(() => callMain<{ count: number; skipped: number } | null>('foods.importFile'));
    setBusy(false);
    if (r) { act(async () => r, `식품 ${r.count.toLocaleString()}개를 가져왔어요${r.skipped ? ` (건너뜀 ${r.skipped}행)` : ''}.`); st.reload(); }
  };
  return (
    <Modal title="식품 DB" onClose={closeModal} foot={<><span style={{ flex: 1 }} /><button className="btn" onClick={closeModal}>닫기</button><button className="btn primary" onClick={run} disabled={busy}>{busy ? '가져오는 중…' : '파일 가져오기'}</button></>}>
      <FoodDbInfo status={st.data} />
    </Modal>
  );
}

export function FoodDbInfo({ status }: { status: { officialCount: number; manualCount: number; foodDb: { fileName: string; importedAt: number; count: number; dataDate: string } | null } | null }) {
  const db = status?.foodDb;
  const imported = useMemo(() => (db ? new Date(db.importedAt + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : ''), [db]);
  return (
    <div>
      <p><strong>현재 상태:</strong> {status ? (status.officialCount ? `공식 식품 ${status.officialCount.toLocaleString()}개` : '공식 식품 없음') : '…'} · 직접 입력 {status?.manualCount ?? 0}개</p>
      {db && <p className="meta">파일 {db.fileName} · 가져온 시각 {imported} KST{db.dataDate ? ` · 자료 기준일 ${db.dataDate}` : ''}</p>}
      <ol className="steps">
        <li>공공데이터포털의 <strong>‘전국통합식품영양성분정보(음식) 표준데이터’</strong>(식품의약품안전처) 또는 식품의약품안전처 <strong>식품영양성분 데이터베이스</strong>에서 CSV(또는 JSON) 파일을 내려받아요.
          <div className="row mt"><button className="btn small" onClick={() => callMain('app.openExternal', OFFICIAL_LINKS.dataGoKr)}>공공데이터포털 열기</button><button className="btn small" onClick={() => callMain('app.openExternal', OFFICIAL_LINKS.kfind)}>식품영양성분 DB 열기</button></div>
        </li>
        <li>‘파일 가져오기’로 그 파일을 고르면 이 PC 안에 검색 색인을 만들어요. 다시 가져오면 공식 자료만 새 파일로 바뀌고, 직접 입력한 식품과 지난 식사 기록의 값은 그대로예요.</li>
      </ol>
      <p className="hint">머리글(식품명, 영양성분함량기준량, 에너지(kcal), 탄수화물(g), 단백질(g), 지방(g), 1인(회)분량 참고량 등)을 보고 열을 찾아요. UTF-8과 EUC-KR 모두 읽어요. 값이 빈 칸이나 ‘-’면 미확인으로 둬요.</p>
    </div>
  );
}
