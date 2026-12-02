import { addDays, compareDate, DateStr, daysInMonth, diffDays, fmtDate, parseDate, TimeStr } from './dates';

export type Recur = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface CalendarEvent {
  id: string;
  title: string;
  date: DateStr; // 시작(첫 회) 날짜
  time: TimeStr | null; // null = 종일
  durationMin: number;
  note: string;
  recur: Recur;
  recurUntil: DateStr | null; // 포함
  remindOffsets: number[]; // 시작 n분 전 알림
  exceptions: DateStr[]; // 이번 항목만 삭제/분리된 날짜
  gameItemId?: string | null;
}

export interface Occurrence {
  eventId: string;
  date: DateStr;
  time: TimeStr | null;
  title: string;
  recur: Recur;
}

export const RECUR_LABEL: Record<Recur, string> = {
  none: '반복 없음',
  daily: '매일',
  weekly: '매주',
  monthly: '매월',
  yearly: '매년',
};

/**
 * n번째 반복의 날짜. 매월·매년 반복에서 그 달에 해당 일이 없으면(예: 31일, 2월 29일)
 * 그 달의 마지막 날로 표시한다.
 */
export function nthOccurrence(start: DateStr, recur: Recur, n: number): DateStr {
  const { y, m, d } = parseDate(start);
  switch (recur) {
    case 'none':
      return start;
    case 'daily':
      return addDays(start, n);
    case 'weekly':
      return addDays(start, 7 * n);
    case 'monthly': {
      const total = (m - 1) + n;
      const yy = y + Math.floor(total / 12);
      const mm = (total % 12) + 1;
      return fmtDate(yy, mm, Math.min(d, daysInMonth(yy, mm)));
    }
    case 'yearly': {
      const yy = y + n;
      return fmtDate(yy, m, Math.min(d, daysInMonth(yy, m)));
    }
  }
}

/** [from, to] 범위(포함)에 해당하는 반복 날짜 목록. 예외 날짜는 제외한다. */
export function occurrenceDates(ev: Pick<CalendarEvent, 'date' | 'recur' | 'recurUntil' | 'exceptions'>, from: DateStr, to: DateStr): DateStr[] {
  const out: DateStr[] = [];
  const end = ev.recurUntil && compareDate(ev.recurUntil, to) < 0 ? ev.recurUntil : to;
  if (compareDate(ev.date, end) > 0) return out;
  const ex = new Set(ev.exceptions);
  if (ev.recur === 'none') {
    if (ev.date >= from && ev.date <= end && !ex.has(ev.date)) out.push(ev.date);
    return out;
  }
  // 시작 인덱스를 대략 추정해 긴 반복도 빠르게 계산한다.
  let n = 0;
  if (compareDate(from, ev.date) > 0) {
    const gap = diffDays(ev.date, from);
    if (ev.recur === 'daily') n = gap;
    else if (ev.recur === 'weekly') n = Math.floor(gap / 7);
    else if (ev.recur === 'monthly') n = Math.max(0, Math.floor(gap / 31) - 1);
    else if (ev.recur === 'yearly') n = Math.max(0, Math.floor(gap / 366) - 1);
  }
  for (let guard = 0; guard < 5000; guard++, n++) {
    const d = nthOccurrence(ev.date, ev.recur, n);
    if (compareDate(d, end) > 0) break;
    if (compareDate(d, from) >= 0 && !ex.has(d)) out.push(d);
  }
  return out;
}

export function expandEvents(events: CalendarEvent[], from: DateStr, to: DateStr): Occurrence[] {
  const out: Occurrence[] = [];
  for (const ev of events) {
    for (const date of occurrenceDates(ev, from, to)) {
      out.push({ eventId: ev.id, date, time: ev.time, title: ev.title, recur: ev.recur });
    }
  }
  out.sort((a, b) => (a.date + (a.time ?? '')).localeCompare(b.date + (b.time ?? '')));
  return out;
}

export type EditScope = 'this' | 'following' | 'all';
export type EventPatch = Partial<Pick<CalendarEvent, 'title' | 'time' | 'durationMin' | 'note' | 'recur' | 'recurUntil' | 'remindOffsets' | 'date'>>;

export interface EditPlan {
  update: CalendarEvent | null; // 수정될 원본 (null이면 원본 삭제)
  create: CalendarEvent | null; // 새로 생기는 일정
}

/**
 * 반복 일정 편집. '이번 항목'은 원본에 예외를 추가하고 단일 일정을 만든다.
 * '이후 항목'은 원본을 전날까지로 자르고 그 날부터 새 반복을 만든다.
 */
export function planEdit(ev: CalendarEvent, occDate: DateStr, scope: EditScope, patch: EventPatch, newId: string): EditPlan {
  if (ev.recur === 'none' || scope === 'all') {
    return { update: { ...ev, ...patch, exceptions: ev.exceptions }, create: null };
  }
  if (scope === 'this') {
    return {
      update: { ...ev, exceptions: uniq([...ev.exceptions, occDate]) },
      create: { ...ev, ...patch, id: newId, date: patch.date ?? occDate, recur: 'none', recurUntil: null, exceptions: [] },
    };
  }
  // following
  const created: CalendarEvent = {
    ...ev,
    ...patch,
    id: newId,
    date: patch.date ?? occDate,
    exceptions: ev.exceptions.filter((d) => d > occDate),
  };
  if (compareDate(occDate, ev.date) <= 0) {
    // 첫 회부터 이후 전부 = 전체 수정
    return { update: { ...created, id: ev.id }, create: null };
  }
  return {
    update: { ...ev, recurUntil: addDays(occDate, -1), exceptions: ev.exceptions.filter((d) => d < occDate) },
    create: created,
  };
}

export function planDelete(ev: CalendarEvent, occDate: DateStr, scope: EditScope): EditPlan {
  if (ev.recur === 'none' || scope === 'all') return { update: null, create: null };
  if (scope === 'this') return { update: { ...ev, exceptions: uniq([...ev.exceptions, occDate]) }, create: null };
  if (compareDate(occDate, ev.date) <= 0) return { update: null, create: null };
  return { update: { ...ev, recurUntil: addDays(occDate, -1) }, create: null };
}

function uniq<T>(a: T[]): T[] {
  return [...new Set(a)];
}
