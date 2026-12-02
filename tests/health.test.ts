import { describe, expect, it } from 'vitest';
import { recommend, shortenItems, Profile } from '../src/domain/workout';
import { weeklyFeedback, Meal } from '../src/domain/meals';
import { makeApi } from './helpers';

const profile: Profile = { heightCm: 170, goal: 'fitness', experience: 'beginner', availableDays: [1, 3, 5], minutesPerSession: 25, equipment: [], avoidTags: [] };

describe('운동 추천', () => {
  it('프로필이 부족하면 필요한 입력을 안내한다', () => {
    const r = recommend({ ...profile, goal: null, minutesPerSession: null }, []);
    expect(r).toEqual({ ok: false, missing: ['목표', '한 번에 쓸 수 있는 시간'] });
  });
  it('이유와 예상 시간을 함께 준다', () => {
    const r = recommend(profile, []);
    if (!r.ok) throw new Error();
    expect(r.recs.length).toBeGreaterThan(0);
    expect(r.recs[0].reasons.length).toBeGreaterThan(1);
    expect(r.recs[0].estMinutes).toBeGreaterThan(0);
  });
  it('피하고 싶은 동작은 대체하거나 제외한다', () => {
    const r = recommend({ ...profile, avoidTags: ['jump', 'knee', 'floor', 'wrist'] }, []);
    if (!r.ok) throw new Error();
    for (const rec of r.recs) for (const it of rec.items) expect(it.tags ?? []).not.toContain('jump');
    expect(r.recs.flatMap((x) => x.excluded).length).toBeGreaterThan(0);
  });
  it('피곤한 체크인이 있으면 가벼운 루틴을 우선한다', () => {
    const r = recommend(profile, [{ date: '2026-12-03', fatigue: 5, sleepHours: 7, mood: 3, soreness: 0, note: '' }]);
    if (!r.ok) throw new Error();
    expect(['walk-mobility', 'stretch-recovery']).toContain(r.recs[0].templateId);
    expect(r.recs[0].reasons.join(' ')).toContain('피로');
  });
  it('체중은 추천에 영향을 주지 않는다 (입력 자체가 없음)', () => {
    expect(recommend.length).toBe(2);
  });
  it('오늘만 짧게는 세트를 줄이되 증량하지 않는다', () => {
    const s = shortenItems([{ name: 'a', sets: 3, reps: 10, seconds: null }, { name: 'b', sets: 1, reps: null, seconds: 900 }]);
    expect(s).toEqual([{ name: 'a', sets: 2, reps: 10, seconds: null }, { name: 'b', sets: 1, reps: null, seconds: 450 }]);
  });
});

describe('당일 운동 변경과 루틴 원본 분리', () => {
  it('오늘만 단축해도 원본 루틴은 그대로이고 다음 주는 원래대로', async () => {
    const { api } = await makeApi(['2026-12-03', '08:00']); // 목요일
    const id = api['routines.save']({ name: '내 루틴', days: [4], items: [{ name: '스쿼트', sets: 4, reps: 12, seconds: null }], source: 'custom', note: '', active: true });
    api['workout.adjust']('2026-12-03', id, 'short');
    const today = api['workout.today']('2026-12-03');
    expect(today[0].status).toBe('short');
    expect(today[0].items[0].sets).toBe(2);
    expect(api['routines.list']()[0].items[0].sets).toBe(4);
    expect(api['workout.today']('2026-12-10')[0]).toMatchObject({ status: 'planned', items: [{ sets: 4 }] });
    api['workout.adjust']('2026-12-03', id, 'done', { rpe: 6 });
    expect(api['workout.today']('2026-12-03')[0]).toMatchObject({ status: 'done', rpe: 6, items: [{ sets: 2 }] });
    api['workout.adjust']('2026-12-03', id, 'reset');
    expect(api['workout.today']('2026-12-03')[0].items[0].sets).toBe(4);
  });
  it('추천을 편집해 적용하면 루틴으로 저장된다', async () => {
    const { api } = await makeApi();
    api['settings.update']({ profile });
    const r = api['workout.recommend']();
    if (!r.ok) throw new Error();
    const rec = r.recs[0];
    const edited = rec.items.slice(0, 2).map((i) => ({ ...i, sets: 1 }));
    api['routines.save']({ name: rec.name + ' (편집)', days: rec.days, items: edited, source: `template:${rec.templateId}`, note: '', active: true });
    const saved = api['routines.list']();
    expect(saved).toHaveLength(1);
    expect(saved[0].items.every((i) => i.sets === 1)).toBe(true);
  });
});

const meal = (date: string, slot: Meal['slot'], tags: string[], extra: Partial<Meal> = {}): Meal => ({ id: Math.random().toString(), date, slot, name: '밥', portion: '', tags, skipped: false, ...extra });

describe('식사 피드백', () => {
  it('기록이 부족하면 조언을 보류한다', () => {
    const f = weeklyFeedback([meal('2026-12-03', 'lunch', ['delivery']), meal('2026-12-02', 'dinner', ['delivery']), meal('2026-12-02', 'lunch', ['delivery'])], '2026-12-03');
    expect(f.status).toBe('insufficient');
    expect(f.patterns).toEqual([]);
    expect(f.action).toBeNull();
    expect(f.needed).toContain('더 기록해');
  });
  it('기록 없는 끼니를 거른 식사로 세지 않는다', () => {
    const meals = ['2026-11-28', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'].flatMap((d) => [meal(d, 'lunch', ['homemade', 'veg']), meal(d, 'dinner', ['homemade', 'veg'])]);
    const f = weeklyFeedback(meals, '2026-12-03');
    expect(f.status).toBe('ok');
    expect(f.patterns.map((p) => p.text).join()).not.toContain('아침');
  });
  it('명시적으로 거른 아침만 패턴으로 본다', () => {
    const days = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'];
    const meals = days.flatMap((d) => [meal(d, 'breakfast', [], { skipped: true }), meal(d, 'lunch', ['homemade', 'veg']), meal(d, 'dinner', ['homemade', 'veg'])]);
    const f = weeklyFeedback(meals, '2026-12-03');
    expect(f.patterns.some((p) => p.text.includes('아침을 걸렀다고'))).toBe(true);
  });
  it('관찰 기간과 근거를 함께 보여주고, 수정하면 반영된다', async () => {
    const { api } = await makeApi(['2026-12-03', '20:00']);
    const ids: string[] = [];
    for (const d of ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']) {
      ids.push(api['meals.save']({ date: d, slot: 'dinner', name: '치킨', portion: '', tags: ['delivery', 'fried'], skipped: false }));
      api['meals.save']({ date: d, slot: 'lunch', name: '도시락', portion: '', tags: ['homemade'], skipped: false });
    }
    const f1 = api['meals.feedback']();
    expect(f1.status).toBe('ok');
    expect(f1.patterns[0].basis).toMatch(/11\/27~12\/3/);
    expect(f1.patterns.some((p) => p.text.includes('배달'))).toBe(true);
    // 두 끼를 집밥으로 수정하면 배달 패턴이 사라진다
    const { meals } = api['meals.range']('2026-11-27', '2026-12-03');
    for (const id of ids.slice(0, 2)) {
      const m = meals.find((x) => x.id === id)!;
      api['meals.save']({ ...m, name: '집밥', tags: ['homemade', 'veg'] });
    }
    const f2 = api['meals.feedback']();
    expect(f2.patterns.some((p) => p.text.includes('배달'))).toBe(false);
  });
  it('식사 계획과 기록은 따로 저장된다', async () => {
    const { api } = await makeApi();
    api['mealPlans.save']({ date: '2026-12-04', slot: 'breakfast', name: '오트밀' });
    const r = api['meals.range']('2026-12-04', '2026-12-04');
    expect(r.meals).toHaveLength(0);
    expect(r.plans).toHaveLength(1);
  });
});
