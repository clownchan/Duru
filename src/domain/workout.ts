// 운동 추천: 외부 AI 없이 템플릿을 고르는 로컬 규칙.
// 체중은 추이 표시에만 쓰고 강도·분량 결정에는 쓰지 않는다. 자동 고강도 증량은 하지 않는다.

export type Goal = 'maintain' | 'fitness' | 'weight' | 'strength';
export type Experience = 'none' | 'beginner' | 'intermediate';
export type Equipment = 'none' | 'mat' | 'dumbbell' | 'band' | 'gym';

export const GOAL_LABEL: Record<Goal, string> = { maintain: '건강 유지', fitness: '체력 향상', weight: '체중 관리', strength: '근력 향상' };
export const EXP_LABEL: Record<Experience, string> = { none: '처음', beginner: '가끔 해 봄', intermediate: '꾸준히 함' };
export const EQUIP_LABEL: Record<Equipment, string> = { none: '맨몸', mat: '매트', dumbbell: '덤벨', band: '밴드', gym: '헬스장' };

export interface Profile {
  heightCm: number | null;
  goal: Goal | null;
  experience: Experience | null;
  availableDays: number[]; // 0=일
  minutesPerSession: number | null;
  equipment: Equipment[];
  avoidTags: string[]; // 피하고 싶은 동작 태그
}

export interface ExerciseItem {
  name: string;
  sets: number;
  reps: number | null;
  seconds: number | null;
  tags?: string[];
}

export interface Routine {
  id: string;
  name: string;
  days: number[];
  items: ExerciseItem[];
  source: string; // 'custom' | 'template:<id>'
  note: string;
  active: boolean;
}

export interface Checkin {
  date: string;
  sleepHours: number | null;
  fatigue: number | null; // 1(가뿐)~5(매우 피곤)
  mood: number | null; // 1(나쁨)~5(좋음)
  soreness: number | null; // 0 없음 ~ 3 심함
  note: string;
}

export const AVOID_TAGS: { tag: string; label: string }[] = [
  { tag: 'jump', label: '점프' },
  { tag: 'knee', label: '무릎을 깊게 굽히는 동작' },
  { tag: 'floor', label: '바닥에 눕거나 엎드리는 동작' },
  { tag: 'wrist', label: '손목에 체중을 싣는 동작' },
  { tag: 'overhead', label: '팔을 머리 위로 드는 동작' },
  { tag: 'run', label: '달리기' },
];

interface Template {
  id: string;
  name: string;
  goals: Goal[];
  levels: Experience[];
  equipment: Equipment[]; // 필요한 장비 (하나라도 있으면 되는 게 아니라 모두 필요)
  minutes: number;
  light: boolean; // 피로할 때 고를 수 있는 가벼운 루틴
  items: ExerciseItem[];
  alternatives?: Record<string, ExerciseItem>; // 회피 태그별 대체 동작
}

export const TEMPLATES: Template[] = [
  {
    id: 'walk-mobility', name: '걷기와 가동성', goals: ['maintain', 'weight', 'fitness'], levels: ['none', 'beginner', 'intermediate'], equipment: [], minutes: 20, light: true,
    items: [
      { name: '빠르게 걷기', sets: 1, reps: null, seconds: 900, tags: [] },
      { name: '목·어깨 돌리기', sets: 1, reps: 10, seconds: null, tags: [] },
      { name: '서서 햄스트링 스트레칭', sets: 2, reps: null, seconds: 30, tags: [] },
    ],
  },
  {
    id: 'stretch-recovery', name: '회복 스트레칭', goals: ['maintain', 'fitness', 'weight', 'strength'], levels: ['none', 'beginner', 'intermediate'], equipment: [], minutes: 12, light: true,
    items: [
      { name: '고양이-소 자세', sets: 1, reps: 10, seconds: null, tags: ['floor', 'wrist'] },
      { name: '서서 옆구리 늘리기', sets: 2, reps: null, seconds: 30, tags: ['overhead'] },
      { name: '종아리 스트레칭', sets: 2, reps: null, seconds: 30, tags: [] },
      { name: '깊은 호흡', sets: 1, reps: null, seconds: 120, tags: [] },
    ],
    alternatives: {
      floor: { name: '의자 잡고 등 둥글게 말기', sets: 1, reps: 10, seconds: null, tags: [] },
      wrist: { name: '의자 잡고 등 둥글게 말기', sets: 1, reps: 10, seconds: null, tags: [] },
      overhead: { name: '허리 옆으로 기울이기(팔 내림)', sets: 2, reps: null, seconds: 30, tags: [] },
    },
  },
  {
    id: 'bodyweight-basic', name: '맨몸 기초 근력', goals: ['maintain', 'fitness', 'strength', 'weight'], levels: ['none', 'beginner'], equipment: [], minutes: 20, light: false,
    items: [
      { name: '의자 스쿼트', sets: 3, reps: 10, seconds: null, tags: ['knee'] },
      { name: '벽 푸시업', sets: 3, reps: 10, seconds: null, tags: ['wrist'] },
      { name: '글루트 브리지', sets: 3, reps: 12, seconds: null, tags: ['floor'] },
      { name: '버드독', sets: 2, reps: 8, seconds: null, tags: ['floor', 'wrist'] },
    ],
    alternatives: {
      knee: { name: '서서 다리 옆으로 들기', sets: 3, reps: 12, seconds: null, tags: [] },
      wrist: { name: '밴드 없이 팔 벌려 등 조이기', sets: 3, reps: 12, seconds: null, tags: [] },
      floor: { name: '선 자세 무릎 올리기', sets: 3, reps: 12, seconds: null, tags: [] },
    },
  },
  {
    id: 'cardio-interval-low', name: '저충격 유산소', goals: ['fitness', 'weight'], levels: ['beginner', 'intermediate'], equipment: [], minutes: 25, light: false,
    items: [
      { name: '제자리 걷기 워밍업', sets: 1, reps: null, seconds: 180, tags: [] },
      { name: '스텝 터치', sets: 4, reps: null, seconds: 60, tags: [] },
      { name: '팔 흔들며 무릎 올리기', sets: 4, reps: null, seconds: 45, tags: [] },
      { name: '점핑잭', sets: 3, reps: null, seconds: 30, tags: ['jump'] },
      { name: '정리 스트레칭', sets: 1, reps: null, seconds: 180, tags: [] },
    ],
    alternatives: { jump: { name: '스텝 잭(점프 없이)', sets: 3, reps: null, seconds: 30, tags: [] } },
  },
  {
    id: 'dumbbell-full', name: '덤벨 전신', goals: ['strength', 'fitness', 'maintain'], levels: ['beginner', 'intermediate'], equipment: ['dumbbell'], minutes: 30, light: false,
    items: [
      { name: '고블릿 스쿼트', sets: 3, reps: 10, seconds: null, tags: ['knee'] },
      { name: '덤벨 로우', sets: 3, reps: 10, seconds: null, tags: [] },
      { name: '덤벨 숄더 프레스', sets: 3, reps: 8, seconds: null, tags: ['overhead'] },
      { name: '루마니안 데드리프트', sets: 3, reps: 10, seconds: null, tags: [] },
    ],
    alternatives: {
      knee: { name: '덤벨 힙 힌지 홀드', sets: 3, reps: null, seconds: 30, tags: [] },
      overhead: { name: '덤벨 래터럴 레이즈(어깨 높이까지)', sets: 3, reps: 10, seconds: null, tags: [] },
    },
  },
  {
    id: 'band-upper', name: '밴드 상체', goals: ['strength', 'maintain', 'fitness'], levels: ['none', 'beginner', 'intermediate'], equipment: ['band'], minutes: 20, light: false,
    items: [
      { name: '밴드 풀어파트', sets: 3, reps: 12, seconds: null, tags: [] },
      { name: '밴드 로우', sets: 3, reps: 12, seconds: null, tags: [] },
      { name: '밴드 체스트 프레스', sets: 3, reps: 10, seconds: null, tags: [] },
    ],
  },
  {
    id: 'gym-machine', name: '머신 기초 순환', goals: ['strength', 'fitness', 'weight', 'maintain'], levels: ['beginner', 'intermediate'], equipment: ['gym'], minutes: 40, light: false,
    items: [
      { name: '러닝머신 걷기', sets: 1, reps: null, seconds: 600, tags: [] },
      { name: '레그 프레스', sets: 3, reps: 12, seconds: null, tags: ['knee'] },
      { name: '랫 풀다운', sets: 3, reps: 12, seconds: null, tags: ['overhead'] },
      { name: '체스트 프레스 머신', sets: 3, reps: 12, seconds: null, tags: [] },
      { name: '시티드 로우', sets: 3, reps: 12, seconds: null, tags: [] },
    ],
    alternatives: {
      knee: { name: '라잉 레그 컬', sets: 3, reps: 12, seconds: null, tags: [] },
      overhead: { name: '시티드 로우(넓게 잡기)', sets: 3, reps: 12, seconds: null, tags: [] },
    },
  },
];

export function missingProfileFields(p: Profile): string[] {
  const miss: string[] = [];
  if (!p.goal) miss.push('목표');
  if (!p.experience) miss.push('운동 경험');
  if (!p.availableDays.length) miss.push('운동 가능한 요일');
  if (!p.minutesPerSession) miss.push('한 번에 쓸 수 있는 시간');
  return miss;
}

/** 최근 컨디션이 낮은지. 근거 문장을 함께 돌려준다. */
export function lowCondition(recent: Checkin[]): { low: boolean; reason: string | null } {
  const last = [...recent].sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!last) return { low: false, reason: null };
  if (last.fatigue != null && last.fatigue >= 4) return { low: true, reason: `${last.date} 체크인에서 피로가 ${last.fatigue}/5였어요.` };
  if (last.soreness != null && last.soreness >= 2) return { low: true, reason: `${last.date} 체크인에서 근육통이 있다고 했어요.` };
  if (last.sleepHours != null && last.sleepHours < 5.5) return { low: true, reason: `${last.date} 수면이 ${last.sleepHours}시간이었어요.` };
  return { low: false, reason: null };
}

export function estimateMinutes(items: ExerciseItem[]): number {
  let sec = 0;
  for (const it of items) {
    const per = it.seconds ?? (it.reps ?? 10) * 4; // 1회 약 4초로 추정
    sec += it.sets * per + Math.max(0, it.sets - 1) * 45; // 세트 사이 휴식 45초
  }
  return Math.max(1, Math.round(sec / 60));
}

export interface Recommendation {
  templateId: string;
  name: string;
  items: ExerciseItem[];
  days: number[];
  estMinutes: number;
  reasons: string[];
  excluded: string[]; // 제외/대체한 동작 설명
}

export type RecommendResult = { ok: true; recs: Recommendation[] } | { ok: false; missing: string[] };

/** 프로필·컨디션으로 검토 가능한 템플릿 후보를 최대 3개 고른다. */
export function recommend(p: Profile, recentCheckins: Checkin[]): RecommendResult {
  const missing = missingProfileFields(p);
  if (missing.length) return { ok: false, missing };
  const goal = p.goal!, exp = p.experience!, minutes = p.minutesPerSession!;
  const have = new Set<Equipment>(['none', ...p.equipment]);
  const cond = lowCondition(recentCheckins);

  const scored = TEMPLATES.filter((t) => t.equipment.every((e) => have.has(e)))
    .filter((t) => t.levels.includes(exp))
    .map((t) => {
      let score = 0;
      if (t.goals.includes(goal)) score += 3;
      if (t.minutes <= minutes) score += 2;
      else score -= Math.ceil((t.minutes - minutes) / 10);
      if (cond.low) score += t.light ? 4 : -2;
      if (t.equipment.length) score += 1; // 가진 장비를 활용
      return { t, score };
    })
    .sort((a, b) => b.score - a.score);

  const recs: Recommendation[] = scored.slice(0, 3).map(({ t }) => {
    const reasons: string[] = [];
    const excluded: string[] = [];
    if (t.goals.includes(goal)) reasons.push(`목표 '${GOAL_LABEL[goal]}'에 맞는 구성이에요.`);
    reasons.push(`운동 경험 '${EXP_LABEL[exp]}' 수준에서 시작할 수 있어요.`);
    reasons.push(t.equipment.length ? `가진 장비(${t.equipment.map((e) => EQUIP_LABEL[e]).join(', ')})를 써요.` : '장비 없이 할 수 있어요.');
    if (cond.low && t.light) reasons.push(`최근 컨디션을 고려해 가벼운 루틴을 골랐어요. ${cond.reason}`);
    if (t.minutes > minutes) reasons.push(`템플릿 기준 ${t.minutes}분이라 가능한 시간(${minutes}분)보다 길어요. 세트를 줄여 조정하세요.`);
    const items: ExerciseItem[] = [];
    for (const it of t.items) {
      const bad = (it.tags ?? []).find((tag) => p.avoidTags.includes(tag));
      if (!bad) { items.push({ ...it }); continue; }
      const alt = t.alternatives?.[bad];
      const label = AVOID_TAGS.find((a) => a.tag === bad)?.label ?? bad;
      if (alt && !(alt.tags ?? []).some((tag) => p.avoidTags.includes(tag))) {
        items.push({ ...alt });
        excluded.push(`'${it.name}' → '${alt.name}' (피하고 싶은 동작: ${label})`);
      } else {
        excluded.push(`'${it.name}' 제외 (피하고 싶은 동작: ${label})`);
      }
    }
    const days = p.availableDays.slice(0, goal === 'maintain' || cond.low ? 3 : 4);
    return { templateId: t.id, name: t.name, items, days, estMinutes: estimateMinutes(items), reasons, excluded };
  }).filter((r) => r.items.length > 0);
  return { ok: true, recs };
}

/** 오늘만 짧게: 세트를 줄이고 시간 기반 동작은 절반으로. 원본 루틴은 바꾸지 않는다. */
export function shortenItems(items: ExerciseItem[]): ExerciseItem[] {
  return items.map((it) => ({
    ...it,
    sets: Math.max(1, Math.ceil(it.sets / 2)),
    seconds: it.seconds != null ? Math.max(15, Math.round(it.seconds / 2)) : null,
  }));
}

export type DayStatus = 'planned' | 'short' | 'rest' | 'done';
export const DAY_STATUS_LABEL: Record<DayStatus, string> = { planned: '예정', short: '오늘만 짧게', rest: '쉬기', done: '완료' };

export interface WorkoutDay {
  date: string;
  routineId: string;
  status: DayStatus;
  itemsOverride: ExerciseItem[] | null;
  rpe: number | null; // 체감 난이도 1~10
}

/** 오늘 보여줄 운동: 루틴 원본 + 당일 조정 */
export function effectiveItems(r: Routine, day: WorkoutDay | undefined): ExerciseItem[] {
  return day?.itemsOverride ?? r.items;
}

export function itemLabel(it: ExerciseItem): string {
  const sec = it.seconds;
  const per = sec != null ? (sec >= 60 ? `${Math.floor(sec / 60)}분${sec % 60 ? ` ${sec % 60}초` : ''}` : `${sec}초`) : `${it.reps ?? 0}회`;
  return it.sets > 1 ? `${it.name} ${it.sets}세트 × ${per}` : `${it.name} ${per}`;
}

// ---------------------------------------------------------------------------
// 지금 나에게 맞는 운동 (v2): 오늘 컨디션·최근 운동·목표·경험·장비·시간으로 한 가지를 고른다.
// 체중은 쓰지 않는다. 진단·재활 처방을 하지 않는다.

export type WorkoutType = 'strength' | 'cardio' | 'light-cardio' | 'recovery';
export const TYPE_LABEL: Record<WorkoutType, string> = { strength: '근력', cardio: '유산소', 'light-cardio': '가벼운 유산소', recovery: '회복·스트레칭' };
export const TEMPLATE_TYPE: Record<string, WorkoutType> = {
  'walk-mobility': 'light-cardio', 'stretch-recovery': 'recovery', 'bodyweight-basic': 'strength', 'cardio-interval-low': 'cardio',
  'dumbbell-full': 'strength', 'band-upper': 'strength', 'gym-machine': 'strength',
};

/** 루틴 동작 구성으로 종류 추정(사용자가 만든 루틴용) */
export function typeOfItems(items: ExerciseItem[], templateId?: string | null): WorkoutType {
  if (templateId && TEMPLATE_TYPE[templateId]) return TEMPLATE_TYPE[templateId];
  const reps = items.filter((i) => i.reps != null).length;
  return reps >= items.length / 2 ? 'strength' : 'cardio';
}

export interface RecentWorkout { date: string; type: WorkoutType; name: string; rpe: number | null }

export interface NowPlan { templateId: string; type: WorkoutType; name: string; items: ExerciseItem[]; estMinutes: number; excluded: string[] }
export type NowResult =
  | { ok: false; missing: string[]; notes: string[] }
  | { ok: true; pick: NowPlan; reasons: string[]; lighter: NowPlan & { reason: string }; notes: string[]; caution: string | null };

function applyAvoid(t: Template, avoid: string[]): { items: ExerciseItem[]; excluded: string[] } {
  const items: ExerciseItem[] = [];
  const excluded: string[] = [];
  for (const it of t.items) {
    const bad = (it.tags ?? []).find((tag) => avoid.includes(tag));
    if (!bad) { items.push({ ...it }); continue; }
    const alt = t.alternatives?.[bad];
    const label = AVOID_TAGS.find((a) => a.tag === bad)?.label ?? bad;
    if (alt && !(alt.tags ?? []).some((tag) => avoid.includes(tag))) { items.push({ ...alt }); excluded.push(`'${it.name}' → '${alt.name}' (피하고 싶은 동작: ${label})`); }
    else excluded.push(`'${it.name}' 제외 (피하고 싶은 동작: ${label})`);
  }
  return { items, excluded };
}

function planFor(t: Template, avoid: string[], minutes: number): NowPlan & { shortened: boolean } {
  const a = applyAvoid(t, avoid);
  let items = a.items;
  let shortened = false;
  if (estimateMinutes(items) > minutes) { items = shortenItems(items); shortened = true; }
  return { templateId: t.id, type: TEMPLATE_TYPE[t.id], name: t.name, items, estMinutes: estimateMinutes(items), excluded: a.excluded, shortened };
}

export function suggestNow(p: Profile, today: string, checkinToday: Checkin | null, recent: RecentWorkout[]): NowResult {
  const missing: string[] = [];
  if (!p.goal) missing.push('목표');
  if (!p.experience) missing.push('운동 경험');
  if (!p.minutesPerSession) missing.push('한 번에 쓸 수 있는 시간');
  const notes: string[] = [];
  if (!checkinToday) notes.push('오늘 컨디션(수면·피로·근육통)을 기록하면 그에 맞춰 골라 드려요. 지금은 컨디션을 모르는 상태로 골랐어요.');
  if (missing.length) return { ok: false, missing, notes };
  const goal = p.goal!, exp = p.experience!, minutes = p.minutesPerSession!;
  const have = new Set<Equipment>(['none', ...p.equipment]);
  const reasons: string[] = [];
  let caution: string | null = null;

  // 오늘 컨디션
  const c = checkinToday;
  const lowBits: string[] = [];
  if (c?.fatigue != null && c.fatigue >= 4) lowBits.push(`피로 ${c.fatigue}/5`);
  if (c?.sleepHours != null && c.sleepHours < 5.5) lowBits.push(`수면 ${c.sleepHours}시간`);
  if (c?.soreness != null && c.soreness >= 2) lowBits.push(c.soreness >= 3 ? '근육통 심함' : '근육통 있음');
  const low = lowBits.length > 0;
  const severeSore = c?.soreness != null && c.soreness >= 3;
  if (severeSore) caution = '근육통이 심하다고 기록했어요. 통증이 날카롭거나 며칠 계속되면 운동을 쉬고 전문가와 상의해 주세요.';

  // 최근 운동
  const doneToday = recent.filter((r) => r.date === today);
  const yesterday = recent.filter((r) => r.date < today).sort((a, b) => b.date.localeCompare(a.date))[0];
  const daysSince = yesterday ? Math.round((Date.parse(today) - Date.parse(yesterday.date)) / 86400000) : null;
  const hardRecent = recent.filter((r) => r.date < today && (r.rpe ?? 0) >= 8);

  const pool = TEMPLATES.filter((t) => t.equipment.every((e) => have.has(e)) && t.levels.includes(exp));
  const score = (t: Template): number => {
    const ty = TEMPLATE_TYPE[t.id];
    let s = 0;
    if (t.goals.includes(goal)) s += 3;
    if (goal === 'strength' && ty === 'strength') s += 2;
    if ((goal === 'weight' || goal === 'fitness') && (ty === 'cardio' || ty === 'light-cardio')) s += 1;
    s -= Math.max(0, Math.ceil((t.minutes - minutes) / 10));
    if (t.equipment.length) s += 1;
    if (low) s += t.light ? 6 : -6;
    if (severeSore) s += ty === 'recovery' ? 6 : -6;
    if (doneToday.length) s += ty === 'recovery' ? 8 : -8;
    if (daysSince === 1 && yesterday && ty === yesterday.type) s -= 3; // 같은 종류 연속은 피함
    if (daysSince === 1 && yesterday?.type === 'strength' && ty !== 'strength') s += 1;
    if (hardRecent.length && !t.light) s -= 1;
    return s;
  };
  const ranked = pool.map((t) => ({ t, s: score(t) })).sort((a, b) => b.s - a.s);
  const best = ranked.find((x) => applyAvoid(x.t, p.avoidTags).items.length > 0)?.t;
  if (!best) return { ok: false, missing: ['가진 장비·경험에 맞는 운동 구성'], notes };
  const pick = planFor(best, p.avoidTags, minutes);

  // 이유(입력별 근거)
  if (doneToday.length) reasons.push(`오늘 이미 '${doneToday[0].name}'을(를) 마쳤어요. 더 하기보다 가볍게 풀어 주는 쪽을 골랐어요.`);
  if (low) reasons.push(`오늘 컨디션(${lowBits.join(', ')})을 고려해 강도가 낮은 운동을 골랐어요.`);
  else if (c) reasons.push(`오늘 컨디션 기록(피로 ${c.fatigue ?? '-'}/5, 수면 ${c.sleepHours ?? '-'}시간)에 무리가 없어 보통 강도로 골랐어요.`);
  if (yesterday && daysSince === 1) reasons.push(`어제 '${yesterday.name}'(${TYPE_LABEL[yesterday.type]})을 했어요.${pick.type !== yesterday.type ? ' 같은 종류가 이어지지 않게 바꿨어요.' : ''}`);
  else if (yesterday) reasons.push(`마지막 운동은 ${daysSince}일 전 '${yesterday.name}'이에요.`);
  else if (!doneToday.length) reasons.push('최근 7일 완료 기록이 없어 부담 없는 구성부터 골랐어요.');
  if (hardRecent.length) reasons.push(`최근 체감 난이도 ${hardRecent[0].rpe}/10인 날이 있어 강도를 올리지 않았어요.`);
  if (best.goals.includes(goal)) reasons.push(`목표 '${GOAL_LABEL[goal]}'에 맞는 종류예요.`);
  reasons.push(`운동 경험 '${EXP_LABEL[exp]}'와 ${best.equipment.length ? `가진 장비(${best.equipment.map((e) => EQUIP_LABEL[e]).join(', ')})` : '장비 없이'}에 맞췄어요.`);
  reasons.push(pick.shortened ? `가능한 시간 ${minutes}분에 맞게 세트를 줄였어요.` : `가능한 시간 ${minutes}분 안에 끝나요.`);

  // 더 가벼운 대안: 고른 것이 가볍지 않으면 가벼운 템플릿, 가벼우면 같은 것을 절반으로
  let lighter: NowPlan & { reason: string };
  if (!best.light) {
    const lt = (severeSore || low ? TEMPLATES.filter((t) => t.id === 'stretch-recovery') : TEMPLATES.filter((t) => t.light && t.equipment.every((e) => have.has(e)))).find((t) => applyAvoid(t, p.avoidTags).items.length);
    const lp = planFor(lt ?? best, p.avoidTags, Math.min(minutes, 15));
    lighter = { ...lp, reason: '힘들게 느껴지면 이것만 해도 충분해요.' };
  } else {
    const items = shortenItems(pick.items);
    lighter = { ...pick, items, estMinutes: estimateMinutes(items), name: `${pick.name}(짧게)`, reason: '시간이 없거나 더 피곤하면 절반만 해요.' };
  }
  return { ok: true, pick, reasons, lighter, notes, caution };
}
