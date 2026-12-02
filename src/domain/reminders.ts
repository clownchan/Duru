import { Anniversary, anniversaryAlerts } from './anniversary';
import { addDays, DateStr, kstDate, kstToEpoch, TimeStr } from './dates';
import { CalendarEvent, occurrenceDates } from './recurrence';

/**
 * 알림 슬롯. key는 (종류, 대상, 회차 날짜, 오프셋)으로 결정되는 고정 값이라
 * 같은 예약을 몇 번 다시 계산해도 같은 key가 나온다. 발송 이력 테이블의 기본 키로 쓰여
 * 재시작·절전 복귀·중복 스캔에서도 한 번만 발송된다.
 */
export interface ReminderSlot {
  key: string;
  kind: 'event' | 'anniversary' | 'custom' | 'todo';
  refId: string;
  fireAt: number; // epoch ms
  title: string;
  body: string;
}

export interface CustomReminder {
  id: string;
  title: string;
  body: string;
  at: number;
}

export interface TodoForReminder {
  id: string;
  title: string;
  dueDate: DateStr | null;
  done: boolean;
}

export interface DndSetting {
  enabled: boolean;
  start: TimeStr; // 예: 23:00
  end: TimeStr; // 예: 07:00
}

export const ALL_DAY_REMIND_TIME = '09:00';
export const TODO_REMIND_TIME = '09:00';
/** 예정 시각에서 이 시간 이상 지난 알림은 팝업 대신 '놓친 알림'으로 남긴다 */
export const LATE_TOLERANCE_MS = 10 * 60 * 1000;
/** 재시작 후 놓친 알림을 찾는 최대 범위 */
export const MAX_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export function offsetLabel(min: number): string {
  if (min === 0) return '정각';
  if (min % 1440 === 0) return `${min / 1440}일 전`;
  if (min % 60 === 0) return `${min / 60}시간 전`;
  return `${min}분 전`;
}

export function buildSlots(
  input: { events: CalendarEvent[]; anniversaries: Anniversary[]; customs: CustomReminder[]; todos: TodoForReminder[] },
  fromMs: number,
  toMs: number,
): ReminderSlot[] {
  const slots: ReminderSlot[] = [];
  // 오프셋을 고려해 날짜 범위를 넉넉히 잡고, 마지막에 fireAt으로 거른다.
  const fromDate = addDays(kstDate(fromMs), -1);
  const toDate = addDays(kstDate(toMs), 32);
  for (const ev of input.events) {
    if (!ev.remindOffsets.length) continue;
    for (const date of occurrenceDates(ev, fromDate, toDate)) {
      const base = kstToEpoch(date, ev.time ?? ALL_DAY_REMIND_TIME);
      for (const off of ev.remindOffsets) {
        slots.push({
          key: `event:${ev.id}:${date}:${off}`,
          kind: 'event',
          refId: ev.id,
          fireAt: base - off * 60000,
          title: ev.title,
          body: `${date} ${ev.time ?? '종일'} · ${offsetLabel(off)}`,
        });
      }
    }
  }
  const aFrom = kstDate(fromMs);
  const aTo = kstDate(toMs);
  for (const a of input.anniversaries) {
    for (const al of anniversaryAlerts(a, aFrom, aTo)) {
      slots.push({
        key: `anniv:${a.id}:${al.occDate}:${al.offset}`,
        kind: 'anniversary',
        refId: a.id,
        fireAt: kstToEpoch(al.alertDate, a.remindTime),
        title: `기념일 · ${a.title}`,
        body: al.offset === 0 ? '오늘이에요.' : `${al.offset}일 남았어요 (${al.occDate}).`,
      });
    }
  }
  for (const c of input.customs) {
    slots.push({ key: `custom:${c.id}`, kind: 'custom', refId: c.id, fireAt: c.at, title: c.title, body: c.body });
  }
  for (const t of input.todos) {
    if (!t.dueDate || t.done) continue;
    slots.push({
      key: `todo:${t.id}:${t.dueDate}`,
      kind: 'todo',
      refId: t.id,
      fireAt: kstToEpoch(t.dueDate, TODO_REMIND_TIME),
      title: `할 일 마감 · ${t.title}`,
      body: '오늘까지예요.',
    });
  }
  return slots.filter((s) => s.fireAt > fromMs && s.fireAt <= toMs).sort((a, b) => a.fireAt - b.fireAt);
}

export function inDnd(ms: number, dnd: DndSetting): boolean {
  if (!dnd.enabled || dnd.start === dnd.end) return false;
  const d = new Date(ms + 9 * 3600000);
  const cur = d.getUTCHours() * 60 + d.getUTCMinutes();
  const [sh, sm] = dnd.start.split(':').map(Number);
  const [eh, em] = dnd.end.split(':').map(Number);
  const s = sh * 60 + sm, e = eh * 60 + em;
  return s < e ? cur >= s && cur < e : cur >= s || cur < e;
}

export type DeliveryStatus = 'sent' | 'held' | 'missed';

/** 발송 방식 결정: 정시 근처면 팝업, 방해 금지면 앱 내 보관, 늦었으면 놓친 알림 */
export function classifyDelivery(slot: ReminderSlot, now: number, dnd: DndSetting): DeliveryStatus {
  if (now - slot.fireAt > LATE_TOLERANCE_MS) return 'missed';
  if (inDnd(now, dnd)) return 'held';
  return 'sent';
}

export interface ReminderLogPort {
  /** 처음 기록되면 true, 이미 있으면 false (INSERT OR IGNORE) */
  tryRecord(slot: ReminderSlot, status: DeliveryStatus, now: number): boolean;
}

/**
 * 한 번의 스캔. lastScan 이후 now까지 도래한 슬롯을 처리한다.
 * 발송 전에 이력을 먼저 기록하고, 기록에 성공한 것만 알린다.
 */
export function runScan(
  input: Parameters<typeof buildSlots>[0],
  lastScan: number,
  now: number,
  dnd: DndSetting,
  log: ReminderLogPort,
  notify: (slot: ReminderSlot) => void,
): { processed: { slot: ReminderSlot; status: DeliveryStatus }[] } {
  // 경계 누락을 막기 위해 1분 겹쳐서 스캔한다. 겹친 슬롯은 이력 키로 걸러진다.
  const from = Math.max(lastScan - 60000, now - MAX_LOOKBACK_MS);
  const processed: { slot: ReminderSlot; status: DeliveryStatus }[] = [];
  if (now <= from) return { processed };
  for (const slot of buildSlots(input, from, now)) {
    const status = classifyDelivery(slot, now, dnd);
    if (log.tryRecord(slot, status, now)) {
      processed.push({ slot, status });
      if (status === 'sent') notify(slot);
    }
  }
  return { processed };
}
