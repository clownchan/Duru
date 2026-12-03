// 앱 서비스 계층: UI가 IPC로 부르는 모든 동작. 저장(Store)·도메인 규칙·수집기를 묶는다.
import { buildCalendar } from '../domain/calendar';
import { AiError, contentHash, Summarizer, validateSummary } from './ai';
import { importFoodFile } from '../domain/foodImport';
import { ACTIVITY_SOURCE, dailyNutrition, estimateEnergy, Food, FORMULA_SOURCE, macroObservation, NutritionProfile, NutritionSnapshot, sumSnapshots, TARGET_ASSUMPTION, targetStatus } from '../domain/nutrition';
import { anniversaryDateInYear, dday, nextAnniversary } from '../domain/anniversary';
import { buildBriefing } from '../domain/briefing';
import { addDays, DateStr, isValidDate, isValidTime, kstDate, weekday } from '../domain/dates';
import { GameItem, isSafeHttpUrl, normalizeUrl, parseEventTimes, sortItems, classify, SourceType } from '../domain/games';
import { Meal, weeklyFeedback, suggestTags, MealSlot } from '../domain/meals';
import { CalendarEvent, EditScope, EventPatch, expandEvents, planDelete, planEdit } from '../domain/recurrence';
import { RecentWorkout, suggestNow, typeOfItems } from '../domain/workout';
import { Checkin, effectiveItems, ExerciseItem, recommend, Routine, shortenItems, estimateMinutes, DayStatus } from '../domain/workout';
import { AppSettings, newId, Store } from '../storage/db';
import type { FoodCatalog } from '../catalog/catalog';
import { collectAll, FetchText, SourceResult } from './collector';

export class ValidationError extends Error {}
const must = (cond: unknown, msg: string) => { if (!cond) throw new ValidationError(msg); };

export interface ApiDeps {
  now: () => number;
  fetchText: FetchText;
  /** 설정된 AI 요약 제공자(키가 없으면 null). 메인 프로세스가 OS 보안 저장소의 키로 만든다. */
  summarizer?: () => Summarizer | null;
  hasAiKey?: () => boolean;
  /** 식약처 음식·가공식품 카탈로그(별도 파일). 아직 가져오지 않았으면 null. */
  catalog?: () => FoodCatalog | null;
}

export type FoodRow = Food & { favorite?: boolean; sameCount?: number };

/** 이름·브랜드·기준량·영양값·1회량·총내용량이 모두 같은 항목은 하나로 묶는다(자료에 같은 제품이 여러 번 등록된 경우). */
function groupSame(list: Food[]): (Food & { sameCount: number })[] {
  const out: (Food & { sameCount: number })[] = [];
  const idx = new Map<string, number>();
  for (const f of list) {
    const sig = f.dataset === 'manual' ? f.key : [f.dataset, f.kind, f.name, f.maker, f.origin, f.basisLabel, f.kcal, f.carb, f.protein, f.fat, f.servingLabel, f.totalLabel].join('|');
    const i = idx.get(sig);
    if (i == null) { idx.set(sig, out.length); out.push({ ...f, sameCount: 1 }); continue; }
    const cur = out[i];
    // 같은 값이면 더 최근 자료를 대표로 보여 준다
    out[i] = { ...((f.dataDate || '') > (cur.dataDate || '') ? f : cur), sameCount: cur.sameCount + 1 };
  }
  return out;
}

function validateSnapshot(n: NutritionSnapshot) {
  must(n.source === 'kfind' || n.source === 'mfds' || n.source === 'manual', '영양 출처를 확인해 주세요.');
  if (n.amount != null) must(Number.isFinite(n.amount) && n.amount > 0 && n.amount <= 10000, '먹은 양을 확인해 주세요.');
  for (const k of ['kcal', 'carb', 'protein', 'fat'] as const) if (n[k] != null) must(Number.isFinite(n[k]!) && n[k]! >= 0 && n[k]! <= 50000, '영양값을 확인해 주세요.');
}

export class DuruApi {
  constructor(public store: Store, private deps: ApiDeps) {}

  private today(): DateStr { return kstDate(this.deps.now()); }

  // ---------- 설정 ----------
  'settings.get'() { return this.store.getSettings(); }
  'settings.update'(patch: Partial<AppSettings>) {
    if (patch.briefingMorning) must(isValidTime(patch.briefingMorning), '브리핑 시간 형식이 올바르지 않아요.');
    if (patch.gameRefreshTime) must(isValidTime(patch.gameRefreshTime), '갱신 시간 형식이 올바르지 않아요.');
    return this.store.updateSettings(patch);
  }

  // ---------- 오늘 ----------
  'today.get'() {
    const now = this.deps.now();
    const today = this.today();
    const s = this.store.getSettings();
    const events = this.store.listEvents();
    const occ = expandEvents(events, today, today);
    const upcoming = expandEvents(events, addDays(today, 1), addDays(today, 7)).slice(0, 5);
    const todos = this.store.listTodos();
    const visibleTodos = todos.filter((t) => !t.done || (t.doneAt != null && kstDate(t.doneAt) === today));
    const anns = this.store.listAnniversaries().map((a) => ({ ...a, dday: dday(a, today), next: nextAnniversary(a, today) })).sort((a, b) => a.dday - b.dday);
    const checkin = this.store.listCheckins(today, today)[0] ?? null;
    const workout = this.workoutForDate(today);
    const sessions = this['workout.sessions'](today);
    const meals = this.store.listMeals(today, today);
    const plans = this.store.listMealPlans(today, addDays(today, 1));
    const games = this.store.listGames().filter((g) => g.enabled);
    const gameName = new Map(games.map((g) => [g.id, g.name]));
    const items = sortItems(this.store.listGameItems(100).filter((i) => gameName.has(i.gameId)), now);
    const newItems = items.filter((i) => !i.manual && i.fetchedAt >= now - 24 * 3600000).length;
    const briefing = buildBriefing({
      now, today,
      occurrences: occ.map((o) => ({ title: o.title, date: o.date, time: o.time })),
      todos: visibleTodos.map((t) => ({ title: t.title, done: t.done, dueDate: t.dueDate })),
      anniversaries: anns.map((a) => ({ title: a.title, dday: a.dday })),
      checkinToday: checkin ? { fatigue: checkin.fatigue, sleepHours: checkin.sleepHours } : null,
      workoutToday: workout[0] ? { name: workout[0].routine.name, status: workout[0].status } : sessions[0] ? { name: sessions[0].name, status: sessions[0].status } : null,
      mealsToday: meals.length,
      gameEndingSoon: items.filter((i) => i.endsAt).map((i) => ({ game: gameName.get(i.gameId)!, title: i.title, endsAt: i.endsAt! })),
      newGameItems: newItems,
      eveningTime: s.briefingEvening,
    });
    const inbox = this.store.listReminderLog(now - 7 * 86400000).filter((r) => !r.seen && (r.status === 'missed' || r.status === 'held'));
    const sources = this.store.listSources();
    return {
      now, today, settings: s, briefing, occurrences: occ, upcoming, todos: visibleTodos, anniversaries: anns.slice(0, 5), checkin, workout, sessions, meals, mealPlans: plans,
      games: items.slice(0, 6).map((i) => ({ ...i, gameName: gameName.get(i.gameId)! })),
      lastGameRefreshAt: s.lastGameRefreshAt,
      sourceProblems: sources.filter((x) => x.enabled && ['network', 'parse', 'blocked'].includes(x.lastStatus)).length,
      inbox,
      latestWeight: this.store.latestWeight(),
    };
  }

  // ---------- 일정 ----------
  'events.range'(from: DateStr, to: DateStr) {
    must(isValidDate(from) && isValidDate(to), '날짜 형식이 올바르지 않아요.');
    const events = this.store.listEvents();
    return { events, occurrences: expandEvents(events, from, to) };
  }
  'events.get'(id: string) { return this.store.getEvent(id); }
  /** 월간 캘린더: 일정 회차·기념일·기한 있는 할 일을 날짜별로 */
  'calendar.range'(from: DateStr, to: DateStr) {
    must(isValidDate(from) && isValidDate(to) && from <= to, '날짜 형식이 올바르지 않아요.');
    return { today: this.today(), days: buildCalendar({ events: this.store.listEvents(), anniversaries: this.store.listAnniversaries(), todos: this.store.listTodos() }, from, to) };
  }
  private validateEvent(e: Partial<CalendarEvent>) {
    if (e.title !== undefined) must(e.title.trim(), '제목을 입력해 주세요.');
    if (e.date !== undefined) must(isValidDate(e.date), '날짜를 확인해 주세요.');
    if (e.time) must(isValidTime(e.time), '시간을 확인해 주세요.');
    if (e.recurUntil) must(isValidDate(e.recurUntil) && (!e.date || e.recurUntil >= e.date), '반복 종료일을 확인해 주세요.');
    if (e.remindOffsets) must(e.remindOffsets.every((n) => Number.isInteger(n) && n >= 0 && n <= 60 * 24 * 30), '알림 시간을 확인해 주세요.');
  }
  'events.create'(e: Pick<CalendarEvent, 'title' | 'date' | 'time' | 'recur'> & Partial<Pick<CalendarEvent, 'durationMin' | 'note' | 'recurUntil' | 'remindOffsets' | 'gameItemId' | 'exceptions'>>) {
    this.validateEvent(e);
    const ev: CalendarEvent = {
      id: newId('ev_'), title: e.title.trim(), date: e.date, time: e.time, recur: e.recur,
      durationMin: e.durationMin ?? 60, note: e.note ?? '', recurUntil: e.recurUntil ?? null, remindOffsets: e.remindOffsets ?? [], gameItemId: e.gameItemId ?? null, exceptions: e.exceptions ?? [],
    };
    this.store.saveEvent(ev);
    return ev;
  }
  'events.update'(id: string, occDate: DateStr, scope: EditScope, patch: EventPatch) {
    const ev = this.store.getEvent(id);
    must(ev, '일정을 찾을 수 없어요.');
    this.validateEvent({ ...patch, date: patch.date ?? undefined });
    const plan = planEdit(ev!, occDate, scope, patch, newId('ev_'));
    this.store.tx(() => {
      if (plan.update) this.store.saveEvent(plan.update);
      if (plan.create) this.store.saveEvent(plan.create);
    });
    return plan;
  }
  'events.delete'(id: string, occDate: DateStr, scope: EditScope) {
    const ev = this.store.getEvent(id);
    if (!ev) return;
    const plan = planDelete(ev, occDate, scope);
    if (plan.update) this.store.saveEvent(plan.update);
    else this.store.deleteEvent(id);
  }

  // ---------- 할 일 ----------
  'todos.list'() { return this.store.listTodos(); }
  'todos.save'(t: { id?: string; title: string; done?: boolean; dueDate?: string | null; anniversaryId?: string | null }) {
    must(t.title?.trim(), '할 일을 입력해 주세요.');
    if (t.dueDate) must(isValidDate(t.dueDate), '기한 날짜를 확인해 주세요.');
    const id = t.id ?? newId('td_');
    this.store.saveTodo({ id, title: t.title.trim(), done: !!t.done, dueDate: t.dueDate ?? null, anniversaryId: t.anniversaryId ?? null });
    return id;
  }
  'todos.toggle'(id: string, done: boolean) {
    const t = this.store.listTodos().find((x) => x.id === id);
    must(t, '할 일을 찾을 수 없어요.');
    this.store.saveTodo({ ...t!, done });
  }
  'todos.delete'(id: string) { this.store.deleteTodo(id); }

  // ---------- 기념일 ----------
  'anniv.list'() {
    const today = this.today();
    const todos = this.store.listTodos();
    return this.store.listAnniversaries().map((a) => ({ ...a, dday: dday(a, today), next: nextAnniversary(a, today), prep: todos.filter((t) => t.anniversaryId === a.id) }));
  }
  'anniv.save'(a: { id?: string; title: string; month: number; day: number; offsetsDays: number[]; remindTime: string; note?: string }) {
    must(a.title?.trim(), '기념일 이름을 입력해 주세요.');
    must(a.month >= 1 && a.month <= 12, '월을 확인해 주세요.');
    must(a.day >= 1 && a.day <= Number(anniversaryDateInYear({ month: a.month, day: 31 }, 2024).slice(8)), '일을 확인해 주세요.');
    must(isValidTime(a.remindTime), '알림 시간을 확인해 주세요.');
    must(a.offsetsDays.every((n) => Number.isInteger(n) && n >= 0 && n <= 60), '알림 시점을 확인해 주세요.');
    const id = a.id ?? newId('an_');
    this.store.saveAnniversary({ id, title: a.title.trim(), month: a.month, day: a.day, offsetsDays: [...new Set(a.offsetsDays)].sort((x, y) => y - x), remindTime: a.remindTime, note: a.note ?? '' });
    return id;
  }
  'anniv.delete'(id: string) { this.store.deleteAnniversary(id); }

  // ---------- 알림 ----------
  'reminders.custom.create'(r: { title: string; body?: string; at: number; refKind?: string; refId?: string }) {
    must(r.title?.trim(), '알림 제목을 입력해 주세요.');
    must(Number.isFinite(r.at) && r.at > this.deps.now() - 60000, '알림 시각은 지금 이후여야 해요.');
    const id = newId('rm_');
    this.store.saveCustomReminder({ id, title: r.title.trim(), body: r.body ?? '', at: r.at, refKind: r.refKind ?? null, refId: r.refId ?? null });
    return id;
  }
  'reminders.custom.list'() { return this.store.listCustomReminders().filter((r) => r.at > this.deps.now() - 86400000); }
  'reminders.custom.delete'(id: string) { this.store.deleteCustomReminder(id); }
  'reminders.log'() { return this.store.listReminderLog(this.deps.now() - 14 * 86400000); }
  'reminders.markSeen'(keys: string[]) { this.store.markRemindersSeen(keys); }

  // ---------- 몸 상태 ----------
  'body.range'(from: DateStr, to: DateStr) {
    return { weights: this.store.listWeights(from, to), checkins: this.store.listCheckins(from, to), workouts: this.store.listWorkoutDays(from, to) };
  }
  'body.setWeight'(date: DateStr, kg: number | null) {
    must(isValidDate(date), '날짜를 확인해 주세요.');
    if (kg != null) must(Number.isFinite(kg) && kg >= 20 && kg <= 300, '체중은 20~300kg 사이로 입력해 주세요.');
    this.store.setWeight(date, kg);
  }
  'body.setCheckin'(c: Checkin) {
    must(isValidDate(c.date), '날짜를 확인해 주세요.');
    if (c.sleepHours != null) must(c.sleepHours >= 0 && c.sleepHours <= 24, '수면 시간을 확인해 주세요.');
    for (const [v, lo, hi] of [[c.fatigue, 1, 5], [c.mood, 1, 5], [c.soreness, 0, 3]] as const) if (v != null) must(v >= lo && v <= hi, '값을 확인해 주세요.');
    this.store.setCheckin(c);
  }
  'body.deleteCheckin'(date: DateStr) { this.store.deleteCheckin(date); }

  // ---------- 운동 ----------
  'workout.recommend'() {
    const today = this.today();
    const s = this.store.getSettings();
    return recommend(s.profile, this.store.listCheckins(addDays(today, -3), today));
  }
  'routines.list'() { return this.store.listRoutines().map((r) => ({ ...r, estMinutes: estimateMinutes(r.items) })); }
  'routines.save'(r: Omit<Routine, 'id'> & { id?: string }) {
    must(r.name?.trim(), '루틴 이름을 입력해 주세요.');
    must(r.items.length > 0, '동작을 하나 이상 넣어 주세요.');
    must(r.items.every((i) => i.name.trim() && i.sets >= 1 && i.sets <= 20 && (i.reps != null || i.seconds != null)), '동작마다 이름·세트와 횟수 또는 시간을 입력해 주세요.');
    must(r.days.every((d) => d >= 0 && d <= 6), '요일을 확인해 주세요.');
    const id = r.id ?? newId('rt_');
    this.store.saveRoutine({ ...r, id, name: r.name.trim() });
    return id;
  }
  'routines.delete'(id: string) { this.store.deleteRoutine(id); }
  private workoutForDate(date: DateStr) {
    const wd = weekday(date);
    const days = this.store.listWorkoutDays(date, date);
    return this.store.listRoutines()
      .filter((r) => r.active && (r.days.includes(wd) || days.some((d) => d.routineId === r.id)))
      .map((r) => {
        const d = days.find((x) => x.routineId === r.id);
        const items = effectiveItems(r, d);
        return { routine: r, status: (d?.status ?? 'planned') as DayStatus, items, rpe: d?.rpe ?? null, estMinutes: estimateMinutes(items) };
      });
  }
  'workout.today'(date?: DateStr) { return this.workoutForDate(date ?? this.today()); }
  /** 당일 조정. 루틴 원본은 바꾸지 않고 workout_days에만 기록한다. */
  'workout.adjust'(date: DateStr, routineId: string, action: 'short' | 'rest' | 'done' | 'reset' | 'custom', opts: { rpe?: number | null; items?: ExerciseItem[] } = {}) {
    const r = this.store.listRoutines().find((x) => x.id === routineId);
    must(r, '루틴을 찾을 수 없어요.');
    const prev = this.store.listWorkoutDays(date, date).find((d) => d.routineId === routineId);
    if (action === 'reset') return this.store.clearWorkoutDay(date, routineId);
    if (action === 'short') return this.store.setWorkoutDay({ date, routineId, status: 'short', itemsOverride: shortenItems(r!.items), rpe: null });
    if (action === 'rest') return this.store.setWorkoutDay({ date, routineId, status: 'rest', itemsOverride: prev?.itemsOverride ?? null, rpe: null });
    if (action === 'custom') return this.store.setWorkoutDay({ date, routineId, status: 'short', itemsOverride: opts.items ?? r!.items, rpe: null });
    if (opts.rpe != null) must(opts.rpe >= 1 && opts.rpe <= 10, '체감 난이도는 1~10이에요.');
    return this.store.setWorkoutDay({ date, routineId, status: 'done', itemsOverride: prev?.itemsOverride ?? null, rpe: opts.rpe ?? null });
  }

  // ---------- 지금 나에게 맞는 운동 (v2) ----------
  private recentWorkouts(today: DateStr, days = 7): RecentWorkout[] {
    const from = addDays(today, -days);
    const routines = new Map(this.store.listRoutines().map((r) => [r.id, r]));
    const out: RecentWorkout[] = [];
    for (const d of this.store.listWorkoutDays(from, today)) {
      const r = routines.get(d.routineId);
      if (d.status !== 'done' || !r) continue;
      const items = d.itemsOverride ?? r.items;
      out.push({ date: d.date, type: typeOfItems(items, r.source.startsWith('template:') ? r.source.slice(9) : null), name: r.name, rpe: d.rpe });
    }
    for (const x of this.store.listSessions(from, today)) {
      if (x.status !== 'done') continue;
      out.push({ date: x.date, type: typeOfItems(x.items, x.source.startsWith('suggest:') ? x.source.slice(8) : null), name: x.name, rpe: x.rpe });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }
  'workout.now'() {
    const today = this.today();
    const s = this.store.getSettings();
    const checkin = this.store.listCheckins(today, today)[0] ?? null;
    const recent = this.recentWorkouts(today);
    return { today, checkin, recent, result: suggestNow(s.profile, today, checkin, recent) };
  }
  'workout.sessions'(date?: DateStr) {
    const d = date ?? this.today();
    return this.store.listSessions(d, d).map((x) => ({ ...x, estMinutes: estimateMinutes(x.items) }));
  }
  /** 확인한 추천을 '그날만' 계획에 넣는다. 루틴·주간 계획은 바꾸지 않는다. */
  'workout.addSession'(x: { date?: DateStr; name: string; items: ExerciseItem[]; source: string; reasons?: string[] }) {
    const date = x.date ?? this.today();
    must(isValidDate(date), '날짜를 확인해 주세요.');
    must(x.name?.trim() && x.items?.length, '운동 구성을 확인해 주세요.');
    must(x.items.every((i) => i.name?.trim() && i.sets >= 1 && i.sets <= 20 && (i.reps != null || i.seconds != null)), '동작마다 세트와 횟수 또는 시간을 확인해 주세요.');
    const id = newId('ws_');
    this.store.saveSession({ id, date, name: x.name.trim(), items: x.items, source: x.source, reasons: x.reasons ?? [], status: 'planned', rpe: null });
    return id;
  }
  'workout.sessionAdjust'(id: string, action: 'done' | 'short' | 'reset' | 'delete', opts: { rpe?: number | null } = {}) {
    const all = this.store.listSessions('0000-01-01', '9999-12-31');
    const x = all.find((s) => s.id === id);
    must(x, '운동을 찾을 수 없어요.');
    if (action === 'delete') return this.store.deleteSession(id);
    if (action === 'short') return this.store.saveSession({ ...x!, items: shortenItems(x!.items), status: 'short' });
    if (action === 'reset') return this.store.saveSession({ ...x!, status: 'planned', rpe: null });
    if (opts.rpe != null) must(opts.rpe >= 1 && opts.rpe <= 10, '체감 난이도는 1~10이에요.');
    return this.store.saveSession({ ...x!, status: 'done', rpe: opts.rpe ?? null });
  }
  'workout.recent'() { return this.recentWorkouts(this.today()); }

  // ---------- 식사 ----------
  'meals.range'(from: DateStr, to: DateStr) {
    return { meals: this.store.listMeals(from, to), plans: this.store.listMealPlans(from, to) };
  }
  'meals.save'(m: Omit<Meal, 'id'> & { id?: string }) {
    must(isValidDate(m.date), '날짜를 확인해 주세요.');
    must(m.skipped || m.name?.trim(), '음식 이름을 입력해 주세요.');
    const id = m.id ?? newId('ml_');
    if (m.nutrition) validateSnapshot(m.nutrition);
    // 영양값을 따로 보내지 않은 수정은 기존 스냅샷을 지킨다(이름·태그만 고칠 때)
    const nutrition = m.skipped ? null : m.nutrition !== undefined ? m.nutrition : (m.id ? this.store.listMeals(m.date, m.date).find((x) => x.id === m.id)?.nutrition ?? null : null);
    this.store.saveMeal({ ...m, nutrition, id, name: m.skipped ? (m.name?.trim() || '거름') : m.name.trim(), portion: m.portion ?? '', tags: m.skipped ? [] : m.tags ?? [] });
    return id;
  }
  'meals.delete'(id: string) { this.store.deleteMeal(id); }
  'meals.suggestTags'(name: string) { return suggestTags(name); }
  'meals.feedback'() { return weeklyFeedback(this.store.listMeals(addDays(this.today(), -6), this.today()), this.today()); }

  // ---------- 식단 (v2) ----------
  'foods.status'() {
    const s = this.store.getSettings();
    const cat = this.catalog();
    return {
      officialCount: this.store.countFoods('mfds') + (cat?.count() ?? 0),
      legacyCount: this.store.countFoods('mfds'),
      manualCount: this.store.countFoods('manual'),
      foodDb: s.foodDb,
      catalog: cat ? cat.imports() : [],
    };
  }
  private catalog(): FoodCatalog | null { return this.deps.catalog?.() ?? null; }
  /** 키로 식품 찾기: 공식 카탈로그(kfind:) 또는 개인 DB(직접 입력·이전 CSV) */
  private findFood(key: string): Food | null {
    if (key.startsWith('kfind:')) return this.catalog()?.get(key) ?? null;
    return this.store.getFood(key);
  }
  /** 이전 버전의 CSV/JSON 가져오기(개인 DB 안의 mfds 색인) */
  'foods.import'(text: string, fileName: string, encoding = 'utf-8') {
    const r = importFoodFile(text, fileName);
    must(!r.missingRequired.length, `필수 열을 찾지 못했어요: ${r.missingRequired.join(', ')}. 식약처 식품영양성분 표준데이터(CSV/JSON)인지 확인해 주세요.`);
    must(r.foods.length > 0, '가져올 식품이 없어요.');
    this.store.replaceFoods('mfds', r.foods);
    const dates = r.foods.map((f) => f.dataDate).filter(Boolean).sort();
    this.store.updateSettings({ foodDb: { fileName, importedAt: this.deps.now(), count: r.foods.length, dataDate: dates[dates.length - 1] ?? '', encoding } });
    return { count: r.foods.length, skipped: r.skipped, columns: r.columns };
  }
  /**
   * 식단 입력 자동완성: 직접 입력한 식품 → 식약처 음식·가공식품(카탈로그) → 이전 CSV 색인 순으로 합친다.
   * 값이 완전히 같은 중복 등록은 하나로 묶고 몇 건인지 알려 준다.
   */
  'foods.search'(q: string): FoodRow[] {
    const favs = new Set(this.store.favoriteFoodKeys());
    const local = this.store.searchFoods(q, 40);
    const manual = local.filter((f) => f.dataset === 'manual');
    const legacy = local.filter((f) => f.dataset !== 'manual');
    const official = this.catalog()?.search(q, 60) ?? [];
    return groupSame([...manual, ...official, ...legacy]).slice(0, 40).map((f) => ({ ...f, favorite: favs.has(f.key) }));
  }
  'foods.get'(key: string) { return this.findFood(key); }
  'foods.listManual'() { return this.store.listManualFoods().map((f) => ({ ...f, favorite: false })); }
  'foods.lists'() {
    const favKeys = this.store.favoriteFoodKeys();
    const keys = new Set(favKeys);
    const resolve = (ks: string[]) => ks.map((k) => this.findFood(k)).filter((f): f is Food => !!f);
    return {
      favorites: resolve(favKeys).map((f) => ({ ...f, favorite: true })),
      recent: resolve(this.store.recentFoodKeys()).map((f) => ({ ...f, favorite: keys.has(f.key) })),
    };
  }
  'foods.setFavorite'(key: string, on: boolean) { must(this.findFood(key), '식품을 찾을 수 없어요.'); this.store.setFoodFavorite(key, on); }
  /** 직접 입력(제품 라벨 등). 비운 값은 미확인으로 저장한다. */
  'foods.saveManual'(f: { key?: string; name: string; maker?: string; basisAmount: number; basisUnit: 'g' | 'ml'; servingAmount?: number | null; kcal: number | null; carb: number | null; protein: number | null; fat: number | null; note?: string }) {
    must(f.name?.trim(), '식품 이름을 입력해 주세요.');
    must(Number.isFinite(f.basisAmount) && f.basisAmount > 0 && f.basisAmount <= 5000, '기준량(g 또는 ml)을 입력해 주세요.');
    for (const v of [f.kcal, f.carb, f.protein, f.fat]) if (v != null) must(Number.isFinite(v) && v >= 0 && v <= 10000, '영양값을 확인해 주세요.');
    if (f.servingAmount != null) must(f.servingAmount > 0 && f.servingAmount <= 5000, '1회 양을 확인해 주세요.');
    const code = f.key?.startsWith('manual:') ? f.key.slice(7) : newId('mf_');
    const food: Food = {
      key: `manual:${code}`, dataset: 'manual', code, name: f.name.trim(), maker: f.maker?.trim() ?? '', category: '직접 입력',
      basisLabel: `${f.basisAmount}${f.basisUnit}`, basisAmount: f.basisAmount, basisUnit: f.basisUnit,
      servingLabel: f.servingAmount ? `${f.servingAmount}${f.basisUnit}` : '', servingAmount: f.servingAmount ?? null,
      kcal: f.kcal, carb: f.carb, protein: f.protein, fat: f.fat, sugar: null, sodium: null,
      sourceName: f.note?.trim() ? `직접 입력(${f.note.trim()})` : '직접 입력', dataDate: kstDate(this.deps.now()),
    };
    this.store.saveFood(food);
    return food;
  }
  'foods.deleteManual'(key: string) { must(key.startsWith('manual:'), '직접 입력한 식품만 지울 수 있어요.'); this.store.deleteFood(key); }

  private latestWeight(): { date: string; kg: number } | null {
    const ws = this.store.listWeights('0000-01-01', this.today());
    return ws.length ? ws[ws.length - 1] : null;
  }
  'diet.energy'() {
    const s = this.store.getSettings();
    const w = this.latestWeight();
    const nutrition = { ...s.nutrition, heightCm: s.nutrition.heightCm ?? s.profile.heightCm };
    const est = estimateEnergy(nutrition, w?.kg ?? null, this.today());
    const t = s.calorieTarget;
    // 확정된 자동 목표가 지금 추정과 다르면 알려만 준다(자동으로 바꾸지 않음)
    const stale = !!(t && t.kind === 'auto' && est.target && (Math.abs(est.target.min - t.min) >= 50 || Math.abs(est.target.max - t.max) >= 50));
    return { profile: nutrition, weight: w, estimate: est, target: t, stale, sources: { formula: FORMULA_SOURCE, activity: ACTIVITY_SOURCE, target: TARGET_ASSUMPTION } };
  }
  'diet.setProfile'(p: Partial<NutritionProfile>) {
    const s = this.store.getSettings();
    const n = { ...s.nutrition, ...p };
    const y = Number(this.today().slice(0, 4));
    if (n.birthYear != null) must(Number.isInteger(n.birthYear) && n.birthYear >= y - 110 && n.birthYear <= y, '출생 연도를 확인해 주세요.');
    if (n.heightCm != null) must(n.heightCm >= 100 && n.heightCm <= 250, '키는 100~250cm 사이로 입력해 주세요.');
    if (n.goalWeightKg != null) must(n.goalWeightKg >= 20 && n.goalWeightKg <= 300, '목표 체중을 확인해 주세요.');
    const patch: Partial<AppSettings> = { nutrition: n };
    if (n.heightCm != null && n.heightCm !== s.profile.heightCm) patch.profile = { ...s.profile, heightCm: n.heightCm };
    return this.store.updateSettings(patch).nutrition;
  }
  /** 목표 확정: auto = 지금 추정 범위를 그대로 고정, user = 직접 입력 */
  'diet.setTarget'(t: { kind: 'auto' } | { kind: 'user'; min: number; max: number; note?: string } | null) {
    if (t == null) return this.store.updateSettings({ calorieTarget: null }).calorieTarget;
    if (t.kind === 'auto') {
      const e = this['diet.energy']().estimate;
      must(e.target, e.hold ?? `먼저 ${e.missing.join(', ')}을(를) 입력해 주세요.`);
      return this.store.updateSettings({ calorieTarget: { kind: 'auto', min: e.target!.min, max: e.target!.max, setAt: this.deps.now(), basisWeightKg: e.basisWeightKg, note: '' } }).calorieTarget;
    }
    must(Number.isFinite(t.min) && Number.isFinite(t.max) && t.min >= 500 && t.max <= 6000 && t.min <= t.max, '목표 범위를 확인해 주세요(500~6000kcal, 최소 ≤ 최대).');
    return this.store.updateSettings({ calorieTarget: { kind: 'user', min: Math.round(t.min), max: Math.round(t.max), setAt: this.deps.now(), basisWeightKg: null, note: t.note ?? '' } }).calorieTarget;
  }
  'diet.day'(date: DateStr) {
    must(isValidDate(date), '날짜를 확인해 주세요.');
    const meals = this.store.listMeals(date, date);
    const eaten = meals.filter((m) => !m.skipped);
    const sum = sumSnapshots(eaten.map((m) => m.nutrition ?? null));
    const t = this.store.getSettings().calorieTarget;
    const unknownItems = eaten.filter((m) => !m.nutrition || m.nutrition.kcal == null).length;
    return { date, meals, sum, unknownItems, target: t, status: t && eaten.length ? targetStatus(sum.totals.kcal, t) : null };
  }
  'diet.week'(end?: DateStr) {
    const e = end ?? this.today();
    const from = addDays(e, -6);
    const days = dailyNutrition(this.store.listMeals(from, e).map((m) => ({ date: m.date, skipped: m.skipped, nutrition: m.nutrition ?? null })), from, e);
    return { from, to: e, days, observation: macroObservation(days), target: this.store.getSettings().calorieTarget };
  }
  'mealPlans.save'(p: { id?: string; date: DateStr; slot: MealSlot; name: string; portion?: string }) {
    must(isValidDate(p.date) && p.name?.trim(), '날짜와 메뉴를 입력해 주세요.');
    const id = p.id ?? newId('mp_');
    this.store.saveMealPlan({ id, date: p.date, slot: p.slot, name: p.name.trim(), portion: p.portion ?? '' });
    return id;
  }
  'mealPlans.delete'(id: string) { this.store.deleteMealPlan(id); }
  'favorites.list'() { return this.store.listFavorites(); }
  'favorites.save'(f: { id?: string; name: string; slot: MealSlot | null; tags: string[] }) {
    must(f.name?.trim(), '메뉴 이름을 입력해 주세요.');
    const id = f.id ?? newId('fv_');
    this.store.saveFavorite({ ...f, id, name: f.name.trim() });
    return id;
  }
  'favorites.delete'(id: string) { this.store.deleteFavorite(id); }

  // ---------- 게임 ----------
  'games.list'() {
    const sources = this.store.listSources();
    return this.store.listGames().map((g) => ({ ...g, sources: sources.filter((s) => s.gameId === g.id) }));
  }
  'games.save'(g: { id?: string; name: string; officialUrl: string; enabled: boolean }) {
    must(g.name?.trim(), '게임 이름을 입력해 주세요.');
    must(isSafeHttpUrl(g.officialUrl), '공식 링크는 http(s) 주소여야 해요.');
    const isNew = !g.id;
    const id = g.id ?? newId('gm_');
    this.store.tx(() => {
      this.store.saveGame({ id, name: g.name.trim(), officialUrl: g.officialUrl.trim(), enabled: g.enabled });
      // 새 게임은 공식 링크로 링크 모드 소스를 만든다. 지원 피드는 따로 추가한다.
      if (isNew) this.store.saveSource({ id: newId('src_'), gameId: id, type: 'link', url: g.officialUrl.trim(), enabled: true, note: '사용자가 추가한 공식 링크' });
    });
    return id;
  }
  'games.delete'(id: string) { this.store.deleteGame(id); }
  'sources.save'(s: { id?: string; gameId: string; type: SourceType; url: string; enabled: boolean; note?: string }) {
    must(isSafeHttpUrl(s.url), '소스 주소는 http(s) 주소여야 해요.');
    must(['rss', 'html-er', 'hoyo-json', 'rendered', 'link'].includes(s.type), '지원하지 않는 소스 형식이에요.');
    const id = s.id ?? newId('src_');
    this.store.saveSource({ id, gameId: s.gameId, type: s.type, url: s.url.trim(), enabled: s.enabled, note: s.note ?? '' });
    return id;
  }
  'sources.delete'(id: string) { this.store.deleteSource(id); }
  async 'games.refresh'(sourceId?: string): Promise<SourceResult[]> {
    const res = await collectAll(this.store, this.deps.fetchText, this.deps.now(), sourceId);
    if (!sourceId) this.store.updateSettings({ lastGameRefreshAt: this.deps.now() });
    return res;
  }
  'games.items'() {
    const games = new Map(this.store.listGames().map((g) => [g.id, g]));
    const sums = this.store.latestSummaries();
    return sortItems(this.store.listGameItems(300), this.deps.now()).filter((i) => games.get(i.gameId)?.enabled).map((i) => {
      const s = sums.get(i.id);
      const fresh = s && s.hash === contentHash(i.title, i.body ?? i.summary);
      const { body, ...rest } = i;
      return { ...rest, hasBody: (body ?? i.summary ?? '').trim().length >= 20, gameName: games.get(i.gameId)!.name, ai: s ? { summary: s.summary, deadlineAt: s.deadlineAt, deadlineText: s.deadlineText, model: s.model, stale: !fresh } : null };
    });
  }

  // ---------- 공지 AI 요약 (v2, 선택 사용) ----------
  'ai.status'() {
    const a = this.store.getSettings().ai;
    return { ...a, hasKey: this.deps.hasAiKey?.() ?? false };
  }
  /** 켜기는 보내는 내용 안내를 본 뒤에만(consent=true). 끄면 새 요청을 보내지 않는다. */
  'ai.configure'(c: { enabled?: boolean; model?: string; consent?: boolean }) {
    const a = this.store.getSettings().ai;
    const next = { ...a };
    if (c.model !== undefined) { must(/^claude-[a-z0-9-]+$/.test(c.model), '모델 이름을 확인해 주세요.'); next.model = c.model; }
    if (c.enabled !== undefined) {
      if (c.enabled) { must(c.consent || a.consentAt, '보내는 내용 안내를 확인해 주세요.'); next.consentAt = a.consentAt ?? this.deps.now(); }
      next.enabled = c.enabled;
    }
    return this.store.updateSettings({ ai: next }).ai;
  }
  private noticeFor(itemId: string) {
    const it = this.store.getGameItem(itemId);
    must(it, '소식을 찾을 수 없어요.');
    const game = this.store.listGames().find((g) => g.id === it!.gameId);
    const body = it!.body ?? it!.summary;
    return { it: it!, hash: contentHash(it!.title, body), notice: { game: game?.name ?? '', title: it!.title, publishedDate: it!.publishedAt ? kstDate(it!.publishedAt) : null, body: body ?? '' } };
  }
  /** 한 공지 요약. 같은 원문 버전은 캐시를 쓴다. 공지 텍스트 외의 개인 데이터는 넣지 않는다. */
  async 'ai.summarize'(itemId: string) {
    const st = this.store.getSettings().ai;
    must(st.enabled, 'AI 요약이 꺼져 있어요. 설정에서 켤 수 있어요.');
    const sm = this.deps.summarizer?.();
    must(sm, 'API 키가 없어요. 설정에서 키를 넣어 주세요.');
    const { it, hash, notice } = this.noticeFor(itemId);
    must(notice.body.trim().length >= 20, '본문이 없어 요약할 수 없어요. 원문을 열어 확인해 주세요.');
    const cached = this.store.getSummary(it.id, hash);
    if (cached) return { ...cached, cached: true };
    let raw;
    try { raw = await sm!.summarize(notice); } catch (e) {
      if (e instanceof AiError) throw new ValidationError(e.message);
      throw new ValidationError('AI 요약 중 오류가 났어요.');
    }
    let v;
    try { v = validateSummary(raw, notice); } catch (e) { throw new ValidationError((e as Error).message); }
    this.store.saveSummary({ itemId: it.id, hash, provider: sm!.provider, model: sm!.model, ...v });
    return { ...v, provider: sm!.provider, model: sm!.model, createdAt: this.deps.now(), cached: false };
  }
  /** 갱신 뒤 요약이 없는 최근 공지만 조금씩(기본 6건). 키 오류·한도면 멈춘다. */
  async 'ai.summarizePending'(limit = 6) {
    const st = this.store.getSettings().ai;
    if (!st.enabled || !this.deps.summarizer?.()) return { done: 0, failed: 0, skipped: true };
    const games = new Map(this.store.listGames().map((g) => [g.id, g]));
    const items = sortItems(this.store.listGameItems(100), this.deps.now()).filter((i) => games.get(i.gameId)?.enabled && !i.manual && (i.body ?? i.summary ?? '').trim().length >= 20);
    let done = 0, failed = 0;
    for (const i of items) {
      if (done + failed >= limit) break;
      if (this.store.getSummary(i.id, contentHash(i.title, i.body ?? i.summary))) continue;
      try { await this['ai.summarize'](i.id); done++; } catch (e) {
        failed++;
        if (/키|한도/.test((e as Error).message)) break;
      }
    }
    return { done, failed, skipped: false };
  }
  /** 수동 소식 등록. 원문 시각은 사용자가 확인해 입력한다. */
  'games.addManual'(m: { gameId: string; title: string; url?: string | null; summary?: string; startsAt?: number | null; endsAt?: number | null }) {
    must(m.title?.trim(), '제목을 입력해 주세요.');
    if (m.url) must(isSafeHttpUrl(m.url), '원문 링크는 http(s) 주소여야 해요.');
    const norm = normalizeUrl(m.url ?? null);
    const item: GameItem = {
      id: newId('gi_'), sourceId: null, gameId: m.gameId, extId: null, normUrl: norm, url: norm ? m.url!.trim() : null, title: m.title.trim(), summary: (m.summary ?? '').trim(),
      category: classify(m.title), publishedAt: this.deps.now(), startsAt: m.startsAt ?? null, endsAt: m.endsAt ?? null, timeText: null, manual: true, fetchedAt: this.deps.now(),
    };
    const n = this.store.insertGameItems([item]);
    must(n > 0, '같은 원문 링크의 소식이 이미 있어요.');
    return item.id;
  }
  'games.hideItem'(id: string) {
    const it = this.store.getGameItem(id);
    if (it?.manual) this.store.deleteGameItem(id); else this.store.hideGameItem(id);
  }
  'games.parseTimes'(text: string) { return parseEventTimes(text); }
  /** 게임 소식을 일정으로. 날짜·시간은 사용자가 확인한 값을 받는다. */
  'games.toEvent'(itemId: string, e: { title: string; date: DateStr; time: string | null; remindOffsets: number[] }) {
    const it = this.store.getGameItem(itemId);
    must(it, '소식을 찾을 수 없어요.');
    return this['events.create']({ title: e.title, date: e.date, time: e.time, durationMin: 30, note: it!.url ?? '', recur: 'none', recurUntil: null, remindOffsets: e.remindOffsets, gameItemId: itemId });
  }
}

export type ApiMethod = Exclude<keyof DuruApi, 'store' | 'constructor'>;
