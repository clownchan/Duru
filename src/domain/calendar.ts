import { addDays, DateStr, daysInMonth, fmtDate, parseDate, weekday } from './dates';
import { CalendarEvent, expandEvents, Recur } from './recurrence';
import { Anniversary, anniversaryDateInYear } from './anniversary';

/** 월간 달력 칸 하나에 놓이는 항목. 시간 있는 일정·종일 일정·기념일·기한 있는 할 일. */
export interface CalendarEntry {
  kind: 'event' | 'anniv' | 'todo';
  id: string; // event id / anniversary id / todo id
  date: DateStr;
  time: string | null; // null = 종일
  title: string;
  recur: Recur | 'yearly-anniv' | 'none';
  fromGame: boolean;
  remindOffsets: number[];
  done?: boolean;
}

/** year-month(1~12)의 6주 격자(일요일 시작). 항상 42칸. */
export function monthGrid(year: number, month: number): DateStr[] {
  const first = fmtDate(year, month, 1);
  const start = addDays(first, -weekday(first));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function shiftMonth(ym: { y: number; m: number }, delta: number): { y: number; m: number } {
  const idx = ym.y * 12 + (ym.m - 1) + delta;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

export function inMonth(d: DateStr, y: number, m: number): boolean {
  const p = parseDate(d);
  return p.y === y && p.m === m;
}

export function monthLabel(y: number, m: number): string { return `${y}년 ${m}월`; }

/** 정렬: 종일(기념일 → 종일 일정 → 할 일) 먼저, 그다음 시각 순, 같으면 제목 순 */
function entryOrder(a: CalendarEntry, b: CalendarEntry): number {
  const rank = (e: CalendarEntry) => (e.time ? 3 : e.kind === 'anniv' ? 0 : e.kind === 'event' ? 1 : 2);
  const r = rank(a) - rank(b);
  if (r) return r;
  if (a.time && b.time && a.time !== b.time) return a.time < b.time ? -1 : 1;
  return a.title.localeCompare(b.title, 'ko');
}

/** [from, to] 날짜별 항목 맵. 반복 일정은 회차로 펼치고, 기념일은 해당 연도 날짜(2/29 → 평년 2/28)로 놓는다. */
export function buildCalendar(
  input: { events: CalendarEvent[]; anniversaries: Anniversary[]; todos: { id: string; title: string; done: boolean; dueDate: string | null }[] },
  from: DateStr,
  to: DateStr,
): Record<DateStr, CalendarEntry[]> {
  const out: Record<DateStr, CalendarEntry[]> = {};
  const push = (e: CalendarEntry) => { (out[e.date] ??= []).push(e); };
  const byId = new Map(input.events.map((e) => [e.id, e]));
  for (const o of expandEvents(input.events, from, to)) {
    const ev = byId.get(o.eventId)!;
    push({ kind: 'event', id: o.eventId, date: o.date, time: o.time, title: o.title, recur: o.recur, fromGame: !!ev.gameItemId, remindOffsets: ev.remindOffsets });
  }
  const fy = parseDate(from).y, ty = parseDate(to).y;
  for (const a of input.anniversaries) {
    for (let y = fy; y <= ty; y++) {
      const d = anniversaryDateInYear(a, y);
      if (d >= from && d <= to) push({ kind: 'anniv', id: a.id, date: d, time: null, title: a.title, recur: 'yearly-anniv', fromGame: false, remindOffsets: [] });
    }
  }
  for (const t of input.todos) {
    if (t.dueDate && t.dueDate >= from && t.dueDate <= to) push({ kind: 'todo', id: t.id, date: t.dueDate, time: null, title: t.title, recur: 'none', fromGame: false, remindOffsets: [], done: t.done });
  }
  for (const k of Object.keys(out)) out[k].sort(entryOrder);
  return out;
}

/** 칸에 보일 개수만큼 자르고 나머지 개수 */
export function cellOverflow<T>(entries: T[], max: number): { shown: T[]; more: number } {
  if (entries.length <= max) return { shown: entries, more: 0 };
  return { shown: entries.slice(0, max - 1), more: entries.length - (max - 1) };
}

export { daysInMonth };
