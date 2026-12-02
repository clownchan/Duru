import { describe, expect, it } from 'vitest';
import { Store, SCHEMA_VERSION } from '../src/storage/db';
import { makeApi } from './helpers';

describe('로컬 저장·재시작·백업', () => {
  it('스키마 버전을 기록한다', async () => {
    const { store } = await makeApi();
    expect(store.version).toBe(SCHEMA_VERSION);
  });
  it('쓰기마다 파일로 내보낼 데이터를 넘기고, 재실행하면 복구된다', async () => {
    const { api, SQL, saved } = await makeApi();
    api['settings.update']({ onboarded: true });
    api['events.create']({ title: '저녁 약속', date: '2026-12-03', time: '19:00', durationMin: 60, note: '', recur: 'none', recurUntil: null, remindOffsets: [30] });
    api['body.setWeight']('2026-12-03', 61.2);
    const reopened = Store.create(SQL, saved());
    expect(reopened.getSettings().onboarded).toBe(true);
    expect(reopened.listEvents()[0].title).toBe('저녁 약속');
    expect(reopened.latestWeight()).toEqual({ date: '2026-12-03', kg: 61.2 });
    expect(reopened.listGames()).toHaveLength(7); // 시드가 다시 들어가지 않는다
  });
  it('백업 파일 검사: Duru DB가 아니면 거절', async () => {
    const { SQL, store } = await makeApi();
    expect(Store.inspect(SQL, store.export())).toMatchObject({ ok: true, version: SCHEMA_VERSION });
    expect(Store.inspect(SQL, new TextEncoder().encode('not a db')).ok).toBe(false);
    const other = new SQL.Database();
    other.run('CREATE TABLE x(a)');
    expect(Store.inspect(SQL, other.export()).ok).toBe(false);
  });
  it('트랜잭션 실패 시 롤백', async () => {
    const { store } = await makeApi();
    expect(() => store.tx(() => { store.run(`INSERT INTO weights(date,kg) VALUES ('2026-12-01', 60)`); throw new Error('x'); })).toThrow();
    expect(store.listWeights('2026-01-01', '2026-12-31')).toEqual([]);
  });
  it('입력 검증', async () => {
    const { api } = await makeApi();
    expect(() => api['events.create']({ title: ' ', date: '2026-12-03', time: null, durationMin: 60, note: '', recur: 'none', recurUntil: null, remindOffsets: [] })).toThrow();
    expect(() => api['events.create']({ title: 'a', date: '2026-02-30', time: null, durationMin: 60, note: '', recur: 'none', recurUntil: null, remindOffsets: [] })).toThrow();
    expect(() => api['body.setWeight']('2026-12-03', 5)).toThrow();
    expect(() => api['anniv.save']({ title: 'x', month: 2, day: 30, offsetsDays: [0], remindTime: '09:00' })).toThrow();
    expect(api['anniv.save']({ title: '윤일 생일', month: 2, day: 29, offsetsDays: [0], remindTime: '09:00' })).toBeTruthy();
  });
});

describe('브리핑', () => {
  it('저녁에 체크인이 없으면 컨디션 기록을 제안하고 편안함 표정', async () => {
    const { api } = await makeApi(['2026-12-03', '21:30']);
    const t = api['today.get']();
    expect(t.briefing.top).toMatchObject({ expression: 'relaxed', action: { target: 'checkin' } });
  });
  it('임박한 일정이 시간대 체크인보다 우선', async () => {
    const { api } = await makeApi(['2026-12-03', '18:30']);
    api['events.create']({ title: '저녁 약속', date: '2026-12-03', time: '19:00', durationMin: 60, note: '', recur: 'none', recurUntil: null, remindOffsets: [] });
    const t = api['today.get']();
    expect(t.briefing.top.expression).toBe('focus');
    expect(t.briefing.top.line).toContain('30분 뒤');
  });
  it('피곤한 체크인이면 배려 표정과 운동 조정', async () => {
    const { api } = await makeApi(['2026-12-03', '13:00']);
    api['body.setCheckin']({ date: '2026-12-03', sleepHours: 4, fatigue: 4, mood: 2, soreness: 0, note: '' });
    expect(api['today.get']().briefing.top).toMatchObject({ expression: 'empathy', action: { target: 'workout' } });
  });
});
