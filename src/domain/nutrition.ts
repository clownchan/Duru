import { DateStr, dateRange } from './dates';

/**
 * 식단 영양 계산. 원칙:
 *  - 값이 없으면 null(미확인)로 두고 절대 0으로 바꾸거나 추정하지 않는다.
 *  - 합계는 "확인된 값만"의 합이며, 미확인 항목 수를 함께 돌려준다.
 */

export interface Food {
  key: string; // dataset:code (예: kfind:D101-..., mfds:D101-..., manual:<id>)
  dataset: FoodDataset;
  code: string;
  name: string;
  maker: string; // 업체명 또는 출처명
  category: string;
  basisLabel: string; // 원문 '영양성분함량기준량' (예: 100g)
  basisAmount: number | null; // 기준량 숫자
  basisUnit: 'g' | 'ml' | null;
  servingLabel: string; // 원문 '1인(회)분량 참고량' 또는 식품중량
  servingAmount: number | null; // 1회 참고량(g/ml)
  kcal: number | null;
  carb: number | null;
  protein: number | null;
  fat: number | null;
  sugar: number | null;
  sodium: number | null; // mg
  sourceName: string; // 출처명
  dataDate: string; // 데이터생성일자/기준일자
  /** 식약처 K-FIND 자료의 구분(데이터구분명: 음식·가공식품 등). 직접 입력은 없음. */
  kind?: string;
  /** 음식 DB의 식품기원명(가정식·외식·급식 등). 같은 이름을 구분하는 데 쓴다. */
  origin?: string;
  /** 총내용량(가공식품) 또는 식품중량(음식) 원문과, 기준량과 같은 단위로 확인된 숫자 */
  totalLabel?: string;
  totalAmount?: number | null;
}

export type FoodDataset = 'kfind' | 'mfds' | 'manual';
/** 양 입력 방식: 직접 g·mL / 1회 섭취참고량 배수 / 총내용량(1개·1봉) 배수 */
export type AmountMode = 'g' | 'serving' | 'total';

export type NutrientKey = 'kcal' | 'carb' | 'protein' | 'fat';
export const NUTRIENTS: { key: NutrientKey; label: string; unit: string }[] = [
  { key: 'kcal', label: '열량', unit: 'kcal' },
  { key: 'carb', label: '탄수화물', unit: 'g' },
  { key: 'protein', label: '단백질', unit: 'g' },
  { key: 'fat', label: '지방', unit: 'g' },
];

/** 식사 기록에 남기는 스냅샷: 기록 당시 값·양·출처. 이후 DB가 바뀌어도 기록은 그대로다. */
export interface NutritionSnapshot {
  source: FoodDataset;
  foodKey: string | null;
  foodName: string;
  sourceName: string; // 예: '식품의약품안전처 식품영양성분DB(2026-12-01)', '직접 입력(제품 라벨)'
  basisLabel: string; // 예: '100g당'
  amount: number | null; // 먹은 양 (g/ml)
  unit: 'g' | 'ml' | null;
  servings: number | null; // 1회 참고량 배수로 입력했을 때
  servingLabel: string;
  kcal: number | null; carb: number | null; protein: number | null; fat: number | null; // 먹은 양 기준 값
  /** 이하 0.4.0부터: 기록 당시 자료 정보(공식 DB가 바뀌어도 기록은 이 값으로 남는다) */
  mode?: AmountMode;
  totals?: number | null; // 총내용량 배수로 입력했을 때
  kind?: string; // 음식·가공식품·직접 입력
  maker?: string;
  origin?: string;
  code?: string;
  dataDate?: string;
  /** 기록 당시 기준량 값(기준량당) */
  basis?: { amount: number | null; unit: 'g' | 'ml' | null; kcal: number | null; carb: number | null; protein: number | null; fat: number | null };
}

/** '100g', '100 ml', '1회 제공량(30g)' 같은 원문에서 숫자와 단위 */
export function parseAmount(s: string | null | undefined): { amount: number; unit: 'g' | 'ml' } | null {
  if (!s) return null;
  const m = String(s).replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(g|그램|ml|mL|ML|밀리리터)/);
  if (!m) return null;
  const amount = Number(m[1]);
  if (!(amount > 0)) return null;
  return { amount, unit: /g|그램/.test(m[2]) && !/ml/i.test(m[2]) ? 'g' : 'ml' };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** 먹은 양(g/ml)에 대한 값. 기준량을 모르면 계산하지 않는다(null). */
export function scaleNutrients(food: Pick<Food, NutrientKey | 'basisAmount'>, amount: number | null): Record<NutrientKey, number | null> {
  const out = { kcal: null, carb: null, protein: null, fat: null } as Record<NutrientKey, number | null>;
  if (amount == null || !(amount > 0) || !food.basisAmount) return out;
  const f = amount / food.basisAmount;
  for (const n of NUTRIENTS) {
    const v = food[n.key];
    out[n.key] = v == null ? null : n.key === 'kcal' ? Math.round(v * f) : round1(v * f);
  }
  return out;
}

/** 입력 모드: g(ml) 직접, 1회 참고량 배수, 총내용량 배수 → 실제 양. 중량·부피를 모르면 환산하지 않는다(null). */
export function amountFromInput(food: Pick<Food, 'servingAmount'> & { totalAmount?: number | null }, mode: AmountMode, value: number): number | null {
  if (!(value > 0)) return null;
  if (mode === 'g') return value;
  if (mode === 'total') return food.totalAmount ? round1(food.totalAmount * value) : null;
  return food.servingAmount ? round1(food.servingAmount * value) : null;
}

/** 'g 입력' 단위 표기: 기준량 단위(mL면 mL) */
export const unitLabel = (u: 'g' | 'ml' | null | undefined) => (u === 'ml' ? 'mL' : 'g');

export function makeSnapshot(food: Food, mode: AmountMode, value: number): NutritionSnapshot {
  const amount = amountFromInput(food, mode, value);
  return {
    source: food.dataset,
    foodKey: food.key,
    foodName: food.name,
    sourceName: food.sourceName,
    basisLabel: food.basisAmount ? `${food.basisAmount}${food.basisUnit ?? 'g'}당` : (food.basisLabel || '기준량 미확인'),
    amount,
    unit: food.basisUnit ?? 'g',
    servings: mode === 'serving' ? value : null,
    servingLabel: food.servingLabel,
    ...scaleNutrients(food, amount),
    mode,
    totals: mode === 'total' ? value : null,
    kind: food.kind ?? (food.dataset === 'manual' ? '직접 입력' : ''),
    maker: food.maker,
    origin: food.origin ?? '',
    code: food.code,
    dataDate: food.dataDate,
    basis: { amount: food.basisAmount, unit: food.basisUnit, kcal: food.kcal, carb: food.carb, protein: food.protein, fat: food.fat },
  };
}

/** 확인된 값만 더한다. 각 영양소별로 미확인 건수를 센다. */
export function sumSnapshots(list: (NutritionSnapshot | null)[]): { totals: Record<NutrientKey, number>; unknown: Record<NutrientKey, number>; items: number; noData: number } {
  const totals = { kcal: 0, carb: 0, protein: 0, fat: 0 };
  const unknown = { kcal: 0, carb: 0, protein: 0, fat: 0 };
  let noData = 0;
  for (const s of list) {
    if (!s) { noData++; for (const n of NUTRIENTS) unknown[n.key]++; continue; }
    for (const n of NUTRIENTS) {
      const v = s[n.key];
      if (v == null) unknown[n.key]++; else totals[n.key] += v;
    }
  }
  totals.kcal = Math.round(totals.kcal);
  totals.carb = round1(totals.carb); totals.protein = round1(totals.protein); totals.fat = round1(totals.fat);
  return { totals, unknown, items: list.length, noData };
}

// ---------------------------------------------------------------------------
// 에너지 필요량 추정

export type Sex = 'male' | 'female';
export type Activity = 'sedentary' | 'light' | 'moderate' | 'active';
export const ACTIVITY: Record<Activity, { factor: number; label: string; desc: string }> = {
  sedentary: { factor: 1.2, label: '거의 앉아서 지냄', desc: '운동을 거의 하지 않음' },
  light: { factor: 1.375, label: '가벼운 활동', desc: '주 1~3일 가벼운 운동' },
  moderate: { factor: 1.55, label: '보통 활동', desc: '주 3~5일 중간 강도 운동' },
  active: { factor: 1.725, label: '활동 많음', desc: '주 6~7일 운동 또는 몸 쓰는 일' },
};
export type Pace = 'slow' | 'normal';
export const PACE: Record<Pace, { kgPerWeek: number; label: string }> = {
  slow: { kgPerWeek: 0.25, label: '천천히(주 0.25kg)' },
  normal: { kgPerWeek: 0.5, label: '보통(주 0.5kg)' },
};
/** 체지방 1kg ≈ 7,700kcal로 보는 단순 환산(근사). */
export const KCAL_PER_KG = 7700;

export interface NutritionProfile {
  sex: Sex | null;
  birthYear: number | null;
  heightCm: number | null;
  activity: Activity | null;
  goalWeightKg: number | null;
  pace: Pace;
  pregnantOrLactating: boolean;
}
export const EMPTY_NUTRITION_PROFILE: NutritionProfile = { sex: null, birthYear: null, heightCm: null, activity: null, goalWeightKg: null, pace: 'slow', pregnantOrLactating: false };

export const FORMULA_SOURCE = 'Mifflin-St Jeor 식(Mifflin MD 외, Am J Clin Nutr 1990;51:241-7). 미국영양학회 체계적 검토(Frankenfield 외, J Am Diet Assoc 2005;105:775-89)에서 건강한 성인 비만·비비만 모두 가장 정확(다수에서 실측의 ±10% 이내)했으나, 노인과 다양한 인종 집단의 자료는 적었다.';
export const ACTIVITY_SOURCE = '활동 계수 1.2~1.725는 기초대사량에 곱하는 일반적인 근사치입니다. 실제 필요량은 사람마다 다르며 ±10% 이상 차이가 날 수 있습니다.';
export const TARGET_ASSUMPTION = '체중 1kg 변화를 약 7,700kcal로 보고 목표 속도만큼 하루 섭취를 줄이거나 늘립니다(근사). 실제 변화는 몸의 적응으로 느려질 수 있어, 장기 계획은 NIH Body Weight Planner처럼 동적 모델을 쓰는 도구가 더 정확합니다.';

export interface EnergyEstimate {
  ok: boolean;
  missing: string[]; // 빠진 입력
  hold: string | null; // 자동 목표를 보류하는 이유
  bmr: number | null; // 추정 기초대사량
  maintenance: number | null; // 추정 유지 필요량
  maintenanceRange: [number, number] | null; // ±10%
  target: { min: number; max: number; direction: 'lose' | 'gain' | 'keep'; dailyDelta: number } | null;
  basisWeightKg: number | null;
  age: number | null;
}

export function ageOn(birthYear: number, today: DateStr): number {
  return Number(today.slice(0, 4)) - birthYear; // 연 나이 기준(만 나이와 최대 1살 차이)
}

export function estimateEnergy(p: NutritionProfile, weightKg: number | null, today: DateStr): EnergyEstimate {
  const missing: string[] = [];
  if (!p.sex) missing.push('성별');
  if (!p.birthYear) missing.push('출생 연도');
  if (!p.heightCm) missing.push('키');
  if (weightKg == null) missing.push('현재 체중');
  if (!p.activity) missing.push('평소 활동량');
  const age = p.birthYear ? ageOn(p.birthYear, today) : null;
  const base: EnergyEstimate = { ok: false, missing, hold: null, bmr: null, maintenance: null, maintenanceRange: null, target: null, basisWeightKg: weightKg, age };
  if (missing.length) return base;
  if (age! < 19) return { ...base, hold: '이 식은 성인(19세 이상)을 대상으로 만들어져 청소년에게는 쓰지 않아요.' };
  if (age! > 80) return { ...base, hold: '이 식의 검증 자료에 80세가 넘는 분이 거의 없어 자동 계산을 하지 않아요.' };
  if (p.pregnantOrLactating) return { ...base, hold: '임신·수유 중에는 필요량이 크게 달라 자동 목표를 만들지 않아요. 의료진과 정해 직접 목표를 넣어 주세요.' };
  const w = weightKg!, h = p.heightCm!;
  const bmr = Math.round(10 * w + 6.25 * h - 5 * age! + (p.sex === 'male' ? 5 : -161));
  const maintenance = Math.round(bmr * ACTIVITY[p.activity!].factor);
  const maintenanceRange: [number, number] = [Math.round(maintenance * 0.9), Math.round(maintenance * 1.1)];
  const est: EnergyEstimate = { ...base, ok: true, bmr, maintenance, maintenanceRange };
  const bmi = w / ((h / 100) ** 2);
  const goal = p.goalWeightKg;
  if (goal == null || Math.abs(goal - w) < 0.5) {
    return { ...est, target: { min: maintenanceRange[0], max: maintenanceRange[1], direction: 'keep', dailyDelta: 0 } };
  }
  const goalBmi = goal / ((h / 100) ** 2);
  if (goal < w && (bmi < 18.5 || goalBmi < 18.5)) return { ...est, hold: '저체중 범위(BMI 18.5 미만)로 줄이는 목표에는 자동 목표를 만들지 않아요.' };
  const delta = Math.round((PACE[p.pace].kgPerWeek * KCAL_PER_KG) / 7);
  const direction = goal < w ? 'lose' : 'gain';
  const center = direction === 'lose' ? maintenance - delta : maintenance + delta;
  if (direction === 'lose' && center < bmr) return { ...est, hold: `이 속도면 하루 목표(${center}kcal)가 추정 기초대사량(${bmr}kcal)보다 낮아져요. 더 천천히 하는 속도를 고르거나 직접 목표를 넣어 주세요.` };
  return { ...est, target: { min: center - 100, max: center + 100, direction, dailyDelta: direction === 'lose' ? -delta : delta } };
}

/** 사용자가 확정한 목표(자동 추정에서 가져왔거나 직접 입력). 체중이 바뀌어도 사용자가 갱신하기 전엔 그대로다. */
export interface CalorieTarget {
  kind: 'auto' | 'user';
  min: number;
  max: number;
  setAt: number;
  basisWeightKg: number | null; // auto일 때 계산에 쓴 체중
  note: string;
}

export function targetStatus(total: number, target: { min: number; max: number }): 'below' | 'within' | 'above' {
  return total < target.min ? 'below' : total > target.max ? 'above' : 'within';
}
export const STATUS_TEXT = { below: '목표 범위보다 적어요', within: '목표 범위 안이에요', above: '목표 범위보다 많아요' } as const;

// ---------------------------------------------------------------------------
// 7일 추이와 관찰

export interface DayNutrition {
  date: DateStr;
  meals: number; // 기록 수(거름 제외)
  skipped: number;
  complete: boolean; // 기록이 있고 모든 항목의 열량·탄단지가 확인됨
  totals: Record<NutrientKey, number>;
  unknownItems: number; // 영양값이 하나라도 미확인인 항목 수
}

export function dailyNutrition(meals: { date: DateStr; skipped: boolean; nutrition: NutritionSnapshot | null }[], from: DateStr, to: DateStr): DayNutrition[] {
  return dateRange(from, to).map((d) => {
    const ms = meals.filter((m) => m.date === d);
    const eaten = ms.filter((m) => !m.skipped);
    const sum = sumSnapshots(eaten.map((m) => m.nutrition));
    const unknownItems = eaten.filter((m) => !m.nutrition || NUTRIENTS.some((n) => m.nutrition![n.key] == null)).length;
    return { date: d, meals: eaten.length, skipped: ms.length - eaten.length, complete: eaten.length > 0 && unknownItems === 0, totals: sum.totals, unknownItems };
  });
}

/** 한국인 영양소 섭취기준(2020, 보건복지부·한국영양학회) 성인 에너지적정비율 */
export const AMDR = { carb: [55, 65], protein: [7, 20], fat: [15, 30] } as const;
export const AMDR_SOURCE = '2020 한국인 영양소 섭취기준(보건복지부·한국영양학회) 성인 에너지적정비율: 탄수화물 55~65%, 단백질 7~20%, 지방 15~30%.';
export const MIN_COMPLETE_DAYS = 3;

export interface MacroObservation {
  ready: boolean;
  completeDays: number;
  needDays: number;
  avg: Record<NutrientKey, number> | null;
  pct: { carb: number; protein: number; fat: number } | null; // 열량 비율(%)
  observation: string | null;
  suggestion: string | null;
  source: string;
}

/** 확인된 기록이 충분한 날(모든 항목 확인)만으로 평균을 내고, 기준을 벗어난 것 하나만 제안한다. */
export function macroObservation(days: DayNutrition[]): MacroObservation {
  const full = days.filter((d) => d.complete && d.totals.kcal > 0);
  const base: MacroObservation = { ready: false, completeDays: full.length, needDays: MIN_COMPLETE_DAYS, avg: null, pct: null, observation: null, suggestion: null, source: AMDR_SOURCE };
  if (full.length < MIN_COMPLETE_DAYS) return base;
  const avg = { kcal: 0, carb: 0, protein: 0, fat: 0 };
  for (const d of full) for (const n of NUTRIENTS) avg[n.key] += d.totals[n.key] / full.length;
  const kc = avg.carb * 4 + avg.protein * 4 + avg.fat * 9;
  const pct = { carb: Math.round((avg.carb * 4 * 100) / kc), protein: Math.round((avg.protein * 4 * 100) / kc), fat: Math.round((avg.fat * 9 * 100) / kc) };
  const r = { kcal: Math.round(avg.kcal), carb: round1(avg.carb), protein: round1(avg.protein), fat: round1(avg.fat) };
  const obs = `영양값이 모두 확인된 ${full.length}일 평균: 탄수화물 ${pct.carb}% · 단백질 ${pct.protein}% · 지방 ${pct.fat}% (열량 기준).`;
  // 벗어난 정도가 가장 큰 하나만 제안
  const off: { key: 'carb' | 'protein' | 'fat'; gap: number; dir: 'low' | 'high' }[] = [];
  for (const k of ['carb', 'protein', 'fat'] as const) {
    const [lo, hi] = AMDR[k];
    if (pct[k] < lo) off.push({ key: k, gap: lo - pct[k], dir: 'low' });
    else if (pct[k] > hi) off.push({ key: k, gap: pct[k] - hi, dir: 'high' });
  }
  off.sort((a, b) => b.gap - a.gap);
  const TIP: Record<string, string> = {
    'protein-low': '단백질 비율이 기준보다 낮아요. 한 끼에 달걀·두부·생선·살코기 같은 단백질 반찬을 하나 더해 보세요.',
    'fat-high': '지방 비율이 기준보다 높아요. 튀김·기름진 메뉴를 한 번쯤 굽거나 찐 메뉴로 바꿔 보세요.',
    'fat-low': '지방 비율이 기준보다 낮아요. 견과류나 식물성 기름을 조금 곁들여도 괜찮아요.',
    'carb-high': '탄수화물 비율이 기준보다 높아요. 밥·면 양을 조금 줄이고 채소나 단백질 반찬을 늘려 보세요.',
    'carb-low': '탄수화물 비율이 기준보다 낮아요. 운동하는 날에는 밥이나 고구마 같은 탄수화물을 챙겨 보세요.',
    'protein-high': '단백질 비율이 기준보다 높아요. 채소와 곡류도 함께 챙겨 균형을 맞춰 보세요.',
  };
  return { ...base, ready: true, avg: r, pct, observation: obs, suggestion: off.length ? TIP[`${off[0].key}-${off[0].dir}`] : null };
}
