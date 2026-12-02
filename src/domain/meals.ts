// 식사 기록 피드백. 사용자가 고르거나 확인한 태그만 근거로 쓰고,
// 음식명으로 열량·영양소를 추정하지 않는다. 기록이 없는 끼니는 거른 것으로 보지 않는다.
import { addDays, DateStr, parseDate } from './dates';

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const SLOT_LABEL: Record<MealSlot, string> = { breakfast: '아침', lunch: '점심', dinner: '저녁', snack: '간식' };
export const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export interface MealTag { id: string; label: string }
export const MEAL_TAGS: MealTag[] = [
  { id: 'veg', label: '채소 포함' },
  { id: 'protein', label: '단백질 위주' },
  { id: 'carb', label: '면·빵·떡 위주' },
  { id: 'fried', label: '튀김·기름진' },
  { id: 'sweet', label: '단 음식·음료' },
  { id: 'delivery', label: '배달·외식' },
  { id: 'late', label: '늦은 시간(밤 9시 이후)' },
  { id: 'homemade', label: '집밥' },
];

export interface Meal {
  id: string;
  date: DateStr;
  slot: MealSlot;
  name: string;
  portion: string;
  tags: string[]; // 사용자가 확인한 태그만
  skipped: boolean; // 사용자가 명시적으로 '걸렀음'을 기록한 경우만 true
  /** 영양 스냅샷(v2). 없으면 미확인. 이전 버전 기록은 모두 null. */
  nutrition?: import('./nutrition').NutritionSnapshot | null;
}

/** 아주 명확한 이름만 태그를 '제안'한다. 확인 전에는 근거로 쓰지 않는다. 애매하면 제안하지 않는다. */
const SUGGEST_RULES: { re: RegExp; tag: string }[] = [
  { re: /(샐러드|나물|쌈|채소|야채)/, tag: 'veg' },
  { re: /(닭가슴살|계란|달걀|두부|연어|프로틴)/, tag: 'protein' },
  { re: /(라면|국수|파스타|우동|짜장|짬뽕|빵|떡볶이|토스트|베이글)/, tag: 'carb' },
  { re: /(치킨|튀김|돈가스|돈까스|감자튀김|후라이드)/, tag: 'fried' },
  { re: /(케이크|과자|아이스크림|초콜릿|라떼|탄산|콜라|사이다|디저트|쿠키|도넛)/, tag: 'sweet' },
  { re: /(배달)/, tag: 'delivery' },
];

export function suggestTags(name: string): string[] {
  const out = new Set<string>();
  for (const r of SUGGEST_RULES) if (r.re.test(name)) out.add(r.tag);
  return [...out];
}

export interface Feedback {
  status: 'insufficient' | 'ok';
  period: { from: DateStr; to: DateStr };
  recordedDays: number;
  mealCount: number;
  untaggedCount: number;
  needed?: string; // 부족할 때 안내
  patterns: { text: string; basis: string }[];
  action: { text: string; basis: string } | null;
}

export const MIN_DAYS = 3;
export const MIN_MEALS = 6;

const short = (d: DateStr) => { const p = parseDate(d); return `${p.m}/${p.d}`; };

export function weeklyFeedback(meals: Meal[], today: DateStr): Feedback {
  const from = addDays(today, -6);
  const inRange = meals.filter((m) => m.date >= from && m.date <= today);
  const eaten = inRange.filter((m) => !m.skipped);
  const days = new Set(inRange.map((m) => m.date));
  const base: Feedback = {
    status: 'insufficient',
    period: { from, to: today },
    recordedDays: days.size,
    mealCount: eaten.length,
    untaggedCount: eaten.filter((m) => m.tags.length === 0).length,
    patterns: [],
    action: null,
  };
  if (days.size < MIN_DAYS || eaten.length < MIN_MEALS) {
    const needDays = Math.max(0, MIN_DAYS - days.size);
    const needMeals = Math.max(0, MIN_MEALS - eaten.length);
    const parts = [];
    if (needDays) parts.push(`${needDays}일`);
    if (needMeals) parts.push(`식사 ${needMeals}건`);
    return { ...base, needed: `피드백을 보려면 최근 7일 중 ${parts.join(', ')} 더 기록해 주세요. 지금은 조언을 보류할게요.` };
  }
  const tagged = eaten.filter((m) => m.tags.length > 0);
  const range = `${short(from)}~${short(today)}`;
  const count = (tag: string) => tagged.filter((m) => m.tags.includes(tag));
  const candidates: { score: number; text: string; basis: string; action: string; actionTag: string }[] = [];
  const pushRatio = (tag: string, min: number, text: (n: number) => string, action: string, slots?: MealSlot[]) => {
    const pool = slots ? tagged.filter((m) => slots.includes(m.slot)) : tagged;
    const hits = pool.filter((m) => m.tags.includes(tag));
    if (pool.length >= 3 && hits.length >= min && hits.length / pool.length >= 0.4) {
      candidates.push({
        score: hits.length / pool.length,
        text: text(hits.length),
        basis: `${range} · 태그가 있는 ${slots ? slots.map((s) => SLOT_LABEL[s]).join('·') + ' ' : ''}식사 ${pool.length}건 중 '${MEAL_TAGS.find((t) => t.id === tag)!.label}' ${hits.length}건 (${[...new Set(hits.map((h) => short(h.date)))].join(', ')})`,
        action,
        actionTag: tag,
      });
    }
  };
  pushRatio('delivery', 3, (n) => `배달·외식이 ${n}번 있었어요.`, '다음 주에 한 끼는 자주 먹는 메뉴 중 집밥으로 미리 계획해 볼까요?');
  pushRatio('late', 2, (n) => `밤 9시 이후 식사가 ${n}번 있었어요.`, '저녁을 조금 앞당기는 날을 하루 정해 보세요.');
  pushRatio('fried', 3, (n) => `튀김·기름진 메뉴가 ${n}번 있었어요.`, '다음에 같은 메뉴를 먹을 때 곁들일 채소 반찬을 하나 정해 보세요.');
  pushRatio('sweet', 3, (n) => `단 음식·음료가 ${n}번 있었어요.`, '단 음료 한 번을 물이나 차로 바꿔 보는 건 어때요?');
  pushRatio('carb', 3, (n) => `면·빵·떡 위주 식사가 ${n}번 있었어요.`, '면 요리를 먹는 날에 단백질 반찬을 하나 더해 보세요.', ['lunch', 'dinner']);
  // 채소: 점심·저녁 중 채소 태그 비율이 낮을 때 (태그된 식사 기준)
  const mains = tagged.filter((m) => m.slot === 'lunch' || m.slot === 'dinner');
  const veg = mains.filter((m) => m.tags.includes('veg'));
  if (mains.length >= 4 && veg.length / mains.length < 0.25) {
    candidates.push({
      score: 1 - veg.length / mains.length,
      text: `점심·저녁에 채소가 포함된 식사가 적었어요 (${veg.length}/${mains.length}).`,
      basis: `${range} · 태그가 있는 점심·저녁 ${mains.length}건 중 '채소 포함' ${veg.length}건`,
      action: '내일 한 끼에 나물이나 샐러드를 곁들이도록 식사 계획에 적어 두세요.',
      actionTag: 'veg',
    });
  }
  // 명시적으로 거른 아침
  const skippedBreakfast = inRange.filter((m) => m.skipped && m.slot === 'breakfast');
  if (skippedBreakfast.length >= 3) {
    candidates.push({
      score: 0.5,
      text: `아침을 걸렀다고 기록한 날이 ${skippedBreakfast.length}일 있었어요.`,
      basis: `${range} · '걸렀음'으로 기록한 아침 ${skippedBreakfast.length}건 (기록하지 않은 날은 세지 않았어요)`,
      action: '전날 밤에 간단한 아침 메뉴 하나를 계획해 두세요.',
      actionTag: 'breakfast',
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates.slice(0, 2);
  if (!top.length) {
    return {
      ...base,
      status: 'ok',
      patterns: [],
      action: null,
      needed: tagged.length < eaten.length / 2 ? `태그가 없는 식사가 ${base.untaggedCount}건이라 패턴을 찾기 어려워요. 기록에 태그를 붙이면 더 정확해져요.` : undefined,
    };
  }
  return {
    ...base,
    status: 'ok',
    patterns: top.map((c) => ({ text: c.text, basis: c.basis })),
    action: { text: top[0].action, basis: top[0].basis },
  };
}
