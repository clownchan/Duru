import { describe, expect, it } from 'vitest';
import { occurrenceDates, planEdit, planDelete, CalendarEvent, expandEvents } from '../src/domain/recurrence';
import { anniversaryDateInYear, dday, nextAnniversary } from '../src/domain/anniversary';
import { buildSlots, runScan, inDnd, ReminderSlot, DeliveryStatus } from '../src/domain/reminders';
import { kstToEpoch, addDays, kstDate } from '../src/domain/dates';
import { Store } from '../src/storage/db';
import { makeApi } from './helpers';

const ev = (p: Partial<CalendarEvent>): CalendarEvent => ({
  id: 'e1', title: '테스트', date: '2026-01-31', time: '09:00', durationMin: 60, note: '', recur: 'none', recurUntil: null, remindOffsets: [], exceptions: [], ...p,
});

describe('반복 일정', () => {
  it('매일·매주 반복을 범위 안에서 펼친다', () => {
    expect(occurrenceDates(ev({ date: '2026-12-01', recur: 'daily' }), '2026-12-03', '2026-12-05')).toEqual(['2026-12-03', '2026-12-04', '2026-12-05']);
    expect(occurrenceDates(ev({ date: '2026-12-01', recur: 'weekly' }), '2026-12-01', '2026-12-20')).toEqual(['2026-12-01', '2026-12-08', '2026-12-15']);
  });
  it('매월 31일은 짧은 달에 마지막 날로 표시한다', () => {
    expect(occurrenceDates(ev({ date: '2026-01-31', recur: 'monthly' }), '2026-01-01', '2026-05-31')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
  });
  it('매년 2월 29일은 평년 2월 28일', () => {
    expect(occurrenceDates(ev({ date: '2024-02-29', recur: 'yearly' }), '2025-01-01', '2028-12-31')).toEqual(['2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  });
  it('오래전에 시작한 반복도 범위 시작부터 정확히 계산한다', () => {
    expect(occurrenceDates(ev({ date: '2020-03-15', recur: 'monthly' }), '2026-12-01', '2026-12-31')).toEqual(['2026-12-15']);
    expect(occurrenceDates(ev({ date: '2019-12-03', recur: 'daily' }), '2026-12-03', '2026-12-03')).toEqual(['2026-12-03']);
  });
  it('반복 종료일과 예외를 지킨다', () => {
    expect(occurrenceDates(ev({ date: '2026-12-01', recur: 'daily', recurUntil: '2026-12-03', exceptions: ['2026-12-02'] }), '2026-11-01', '2026-12-31')).toEqual(['2026-12-01', '2026-12-03']);
  });
  it('이번 항목만 수정: 원본에 예외, 단일 일정 생성', () => {
    const base = ev({ date: '2026-12-01', recur: 'weekly' });
    const p = planEdit(base, '2026-12-08', 'this', { time: '10:00' }, 'e2');
    expect(p.update!.exceptions).toEqual(['2026-12-08']);
    expect(p.create).toMatchObject({ id: 'e2', date: '2026-12-08', time: '10:00', recur: 'none' });
    const all = expandEvents([p.update!, p.create!], '2026-12-01', '2026-12-22');
    expect(all.map((o) => `${o.date} ${o.time}`)).toEqual(['2026-12-01 09:00', '2026-12-08 10:00', '2026-12-15 09:00', '2026-12-22 09:00']);
  });
  it('이후 항목 수정: 원본은 전날까지, 새 반복이 이어진다', () => {
    const base = ev({ date: '2026-12-01', recur: 'weekly', exceptions: ['2026-12-08', '2026-12-22'] });
    const p = planEdit(base, '2026-12-15', 'following', { title: '바뀐 제목' }, 'e2');
    expect(p.update).toMatchObject({ recurUntil: '2026-12-14', exceptions: ['2026-12-08'] });
    expect(p.create).toMatchObject({ date: '2026-12-15', title: '바뀐 제목', recur: 'weekly', exceptions: ['2026-12-22'] });
    const all = expandEvents([p.update!, p.create!], '2026-12-01', '2026-12-29');
    expect(all.map((o) => `${o.date} ${o.title}`)).toEqual(['2026-12-01 테스트', '2026-12-15 바뀐 제목', '2026-12-29 바뀐 제목']);
  });
  it('이후 항목 삭제와 이번 항목 삭제', () => {
    const base = ev({ date: '2026-12-01', recur: 'daily' });
    expect(planDelete(base, '2026-12-05', 'following').update!.recurUntil).toBe('2026-12-04');
    expect(planDelete(base, '2026-12-05', 'this').update!.exceptions).toEqual(['2026-12-05']);
    expect(planDelete(base, '2026-12-01', 'following').update).toBeNull();
  });
});

describe('기념일', () => {
  it('2월 29일은 평년에 2월 28일', () => {
    expect(anniversaryDateInYear({ month: 2, day: 29 }, 2027)).toBe('2027-02-28');
    expect(anniversaryDateInYear({ month: 2, day: 29 }, 2028)).toBe('2028-02-29');
    expect(nextAnniversary({ month: 2, day: 29 }, '2027-03-01')).toBe('2028-02-29');
  });
  it('D-day 계산 (연말 경계 포함)', () => {
    expect(dday({ month: 12, day: 10 }, '2026-12-03')).toBe(7);
    expect(dday({ month: 1, day: 2 }, '2026-12-31')).toBe(2);
    expect(dday({ month: 12, day: 3 }, '2026-12-03')).toBe(0);
  });
});

describe('알림 예약과 중복 방지', () => {
  const dnd = { enabled: false, start: '23:00', end: '07:00' };
  const memLog = () => {
    const keys = new Map<string, DeliveryStatus>();
    return { keys, tryRecord: (s: ReminderSlot, st: DeliveryStatus) => (keys.has(s.key) ? false : (keys.set(s.key, st), true)) };
  };

  it('반복 일정 알림은 회차별 고정 key로 만들어진다', () => {
    const e = ev({ date: '2026-12-01', recur: 'daily', time: '09:00', remindOffsets: [10, 0] });
    const slots = buildSlots({ events: [e], anniversaries: [], customs: [], todos: [] }, kstToEpoch('2026-12-02', '00:00'), kstToEpoch('2026-12-03', '23:59'));
    expect(slots.map((s) => s.key)).toEqual(['event:e1:2026-12-02:10', 'event:e1:2026-12-02:0', 'event:e1:2026-12-03:10', 'event:e1:2026-12-03:0']);
  });

  it('같은 구간을 다시 스캔해도(재처리·절전 복귀) 한 번만 발송한다', () => {
    const e = ev({ date: '2026-12-01', recur: 'daily', time: '09:00', remindOffsets: [0] });
    const input = { events: [e], anniversaries: [], customs: [], todos: [] };
    const log = memLog();
    const sent: string[] = [];
    const t0 = kstToEpoch('2026-12-03', '08:59');
    const t1 = kstToEpoch('2026-12-03', '09:00') + 5000;
    runScan(input, t0, t1, dnd, log, (s) => sent.push(s.key));
    runScan(input, t0, t1, dnd, log, (s) => sent.push(s.key)); // 같은 구간 재처리
    runScan(input, t0 - 3600000, t1 + 30000, dnd, log, (s) => sent.push(s.key)); // 겹치는 구간
    expect(sent).toEqual(['event:e1:2026-12-03:0']);
  });

  it('절전에서 늦게 깨어나면 팝업 대신 놓친 알림으로 남긴다', () => {
    const e = ev({ date: '2026-12-03', time: '09:00', remindOffsets: [0] });
    const log = memLog();
    const sent: string[] = [];
    const r = runScan({ events: [e], anniversaries: [], customs: [], todos: [] }, kstToEpoch('2026-12-03', '08:00'), kstToEpoch('2026-12-03', '11:30'), dnd, log, (s) => sent.push(s.key));
    expect(sent).toEqual([]);
    expect(r.processed[0].status).toBe('missed');
  });

  it('방해 금지 중에는 앱 안 목록에 보관한다', () => {
    const night = { enabled: true, start: '23:00', end: '07:00' };
    expect(inDnd(kstToEpoch('2026-12-03', '23:30'), night)).toBe(true);
    expect(inDnd(kstToEpoch('2026-12-03', '06:59'), night)).toBe(true);
    expect(inDnd(kstToEpoch('2026-12-03', '07:00'), night)).toBe(false);
    const e = ev({ date: '2026-12-03', time: '23:30', remindOffsets: [0] });
    const log = memLog();
    const sent: string[] = [];
    runScan({ events: [e], anniversaries: [], customs: [], todos: [] }, kstToEpoch('2026-12-03', '23:29'), kstToEpoch('2026-12-03', '23:30'), night, log, (s) => sent.push(s.key));
    expect(sent).toEqual([]);
    expect([...log.keys.values()]).toEqual(['held']);
  });

  it('복수 기념일 알림(7일 전·1일 전·당일)이 각각 한 번씩', () => {
    const a = { id: 'a1', title: '지민 생일', month: 12, day: 10, offsetsDays: [7, 1, 0], remindTime: '09:00', note: '' };
    const slots = buildSlots({ events: [], anniversaries: [a], customs: [], todos: [] }, kstToEpoch('2026-12-01', '00:00'), kstToEpoch('2026-12-11', '00:00'));
    expect(slots.map((s) => s.key)).toEqual(['anniv:a1:2026-12-10:7', 'anniv:a1:2026-12-10:1', 'anniv:a1:2026-12-10:0']);
  });

  it('DB 이력으로 앱 재시작 후에도 같은 예약을 다시 보내지 않는다', async () => {
    const { api, store, SQL, clock } = await makeApi(['2026-12-03', '08:50']);
    api['events.create']({ title: '회의', date: '2026-12-03', time: '09:00', durationMin: 60, note: '', recur: 'daily', recurUntil: null, remindOffsets: [5] });
    const sent: string[] = [];
    const scan = (s: Store, from: number) => {
      runScan({ events: s.listEvents(), anniversaries: s.listAnniversaries(), customs: s.listCustomReminders(), todos: [] }, from, clock.now, dnd,
        { tryRecord: (slot, st) => s.tryRecordReminder(slot, st, clock.now) }, (slot) => sent.push(slot.key));
    };
    clock.now = kstToEpoch('2026-12-03', '08:55') + 1000;
    scan(store, kstToEpoch('2026-12-03', '08:50'));
    // 재시작: 저장된 파일로 새 Store를 연다
    const reopened = Store.create(SQL, store.export());
    scan(reopened, kstToEpoch('2026-12-03', '08:50'));
    expect(sent).toEqual(['event:' + store.listEvents()[0].id + ':2026-12-03:5']);
    expect(reopened.listReminderLog(0)).toHaveLength(1);
  });
});

describe('날짜 경계', () => {
  it('KST 자정 경계', () => {
    expect(kstDate(Date.UTC(2026, 11, 2, 14, 59))).toBe('2026-12-02');
    expect(kstDate(Date.UTC(2026, 11, 2, 15, 0))).toBe('2026-12-03');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});
