import { describe, expect, it } from 'vitest';
import { suggestNow, Profile, Checkin } from '../src/domain/workout';
import { makeApi } from './helpers';

const P: Profile = { heightCm: 170, goal: 'strength', experience: 'beginner', availableDays: [1, 3, 5], minutesPerSession: 30, equipment: ['dumbbell'], avoidTags: [] };
const ck = (o: Partial<Checkin>): Checkin => ({ date: '2026-12-03', sleepHours: 7, fatigue: 2, mood: 3, soreness: 0, note: '', ...o });

describe('지금 나에게 맞는 운동', () => {
  it('정보가 없으면 무엇이 필요한지 알려 준다', () => {
    const r = suggestNow({ ...P, goal: null, minutesPerSession: null }, '2026-12-03', null, []);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.missing).toEqual(['목표', '한 번에 쓸 수 있는 시간']);
  });
  it('컨디션이 좋고 근력 목표면 근력 한 가지와 이유·시간·가벼운 대안을 낸다', () => {
    const r = suggestNow(P, '2026-12-03', ck({}), []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pick.type).toBe('strength');
    expect(r.pick.estMinutes).toBeLessThanOrEqual(30);
    expect(r.reasons.join(' ')).toMatch(/컨디션/);
    expect(r.lighter.estMinutes).toBeLessThan(r.pick.estMinutes);
  });
  it('피로·수면 부족이면 가벼운 운동을 고른다(체중은 입력에 없음)', () => {
    const r = suggestNow(P, '2026-12-03', ck({ fatigue: 5, sleepHours: 4 }), []);
    expect(r.ok && ['light-cardio', 'recovery']).toContain(r.ok ? r.pick.type : '');
    if (r.ok) expect(r.reasons[0]).toMatch(/피로 5\/5, 수면 4시간/);
  });
  it('어제 근력을 했으면 같은 종류를 이어서 고르지 않는다', () => {
    const r = suggestNow({ ...P, goal: 'fitness' }, '2026-12-03', ck({}), [{ date: '2026-12-02', type: 'strength', name: '덤벨 전신', rpe: 6 }]);
    expect(r.ok && r.pick.type).not.toBe('strength');
  });
  it('근육통이 심하면 회복 위주로 고르고 주의 문구만 낸다(진단 없음)', () => {
    const r = suggestNow(P, '2026-12-03', ck({ soreness: 3 }), []);
    expect(r.ok && r.pick.type).toBe('recovery');
    expect(r.ok && r.caution).toMatch(/전문가와 상의/);
  });
  it('오늘 계획에 넣으면 그날만 바뀌고 루틴·다음 날은 그대로', async () => {
    const { api, clock } = await makeApi(['2026-12-03', '08:00']);
    api['settings.update']({ profile: P });
    const rid = api['routines.save']({ name: '주간 루틴', days: [4], items: [{ name: '스쿼트', sets: 3, reps: 10, seconds: null }], source: 'manual', note: '', active: true });
    const now = api['workout.now']();
    expect(now.result.ok).toBe(true);
    if (!now.result.ok) return;
    api['workout.addSession']({ name: now.result.pick.name, items: now.result.pick.items, source: `suggest:${now.result.pick.templateId}` });
    expect(api['workout.sessions']()).toHaveLength(1);
    expect(api['routines.list']().find((r) => r.id === rid)!.items).toHaveLength(1);
    const sid = api['workout.sessions']()[0].id;
    api['workout.sessionAdjust'](sid, 'done', { rpe: 7 });
    expect(api['workout.recent']()[0]).toMatchObject({ date: '2026-12-03', rpe: 7 });
    clock.now += 86400000;
    expect(api['workout.sessions']()).toHaveLength(0);
    // 오늘 이미 했으면 다음 추천은 회복 쪽
    clock.now -= 86400000;
    const again = api['workout.now']().result;
    expect(again.ok && again.pick.type).toBe('recovery');
  });
});
