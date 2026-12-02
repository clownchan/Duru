import { describe, expect, it } from 'vitest';
import { buildCalendar, cellOverflow, monthGrid, shiftMonth } from '../src/domain/calendar';
import { makeApi } from './helpers';

describe('월간 캘린더', () => {
  it('6주 격자는 일요일에 시작하고 그 달 1일과 말일을 포함한다', () => {
    const g = monthGrid(2026, 12);
    expect(g).toHaveLength(42);
    expect(g[0]).toBe('2026-11-29');
    expect(g).toContain('2026-12-01');
    expect(g).toContain('2026-12-31');
  });
  it('달 이동은 연도를 넘긴다', () => {
    expect(shiftMonth({ y: 2026, m: 12 }, 1)).toEqual({ y: 2027, m: 1 });
    expect(shiftMonth({ y: 2026, m: 1 }, -1)).toEqual({ y: 2025, m: 12 });
  });
  it('반복 일정·종일·기념일(2/29 평년)·할 일 기한을 날짜별로 정렬해 놓는다', () => {
    const days = buildCalendar({
      events: [
        { id: 'a', title: '회의', date: '2027-02-01', time: '10:00', durationMin: 60, note: '', recur: 'weekly', recurUntil: null, remindOffsets: [10], exceptions: [] },
        { id: 'b', title: '휴가', date: '2027-02-08', time: null, durationMin: 60, note: '', recur: 'none', recurUntil: null, remindOffsets: [], exceptions: [], gameItemId: 'gi1' },
        { id: 'c', title: '아침', date: '2027-02-08', time: '08:00', durationMin: 60, note: '', recur: 'none', recurUntil: null, remindOffsets: [], exceptions: [] },
      ],
      anniversaries: [{ id: 'n', title: '윤일 생일', month: 2, day: 29, offsetsDays: [0], remindTime: '09:00', note: '' }],
      todos: [{ id: 't', title: '서류', done: false, dueDate: '2027-02-08' }],
    }, '2027-02-01', '2027-02-28');
    expect(Object.keys(days).filter((d) => days[d].some((e) => e.id === 'a'))).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22']);
    expect(days['2027-02-08'].map((e) => e.title)).toEqual(['휴가', '서류', '아침', '회의']);
    expect(days['2027-02-08'][0].fromGame).toBe(true);
    expect(days['2027-02-28'][0]).toMatchObject({ kind: 'anniv', title: '윤일 생일' });
  });
  it('칸에 다 못 넣으면 +N개를 남긴다', () => {
    expect(cellOverflow([1, 2, 3], 3)).toEqual({ shown: [1, 2, 3], more: 0 });
    expect(cellOverflow([1, 2, 3, 4, 5], 3)).toEqual({ shown: [1, 2], more: 3 });
  });
  it('API로 추가·이번 항목만 수정한 일정이 달력에 바로 반영된다', async () => {
    const { api } = await makeApi();
    const ev = api['events.create']({ title: '수업', date: '2026-12-01', time: '18:00', recur: 'weekly' });
    api['events.update'](ev.id, '2026-12-08', 'this', { time: '19:00' });
    const r = api['calendar.range']('2026-11-29', '2027-01-09');
    expect(r.days['2026-12-01'][0].time).toBe('18:00');
    expect(r.days['2026-12-08'][0].time).toBe('19:00');
    expect(r.days['2026-12-15'][0].time).toBe('18:00');
  });
});
