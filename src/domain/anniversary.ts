import { addDays, compareDate, DateStr, daysInMonth, diffDays, fmtDate, parseDate, TimeStr } from './dates';

export interface Anniversary {
  id: string;
  title: string;
  month: number; // 1-12 (양력)
  day: number; // 1-31
  offsetsDays: number[]; // n일 전 알림 (0 = 당일)
  remindTime: TimeStr;
  note: string;
}

export const FEB29_RULE = '2월 29일 기념일은 평년에는 2월 28일(그 달의 마지막 날)로 표시하고 알려요.';

/** 해당 연도의 기념일 날짜. 2월 29일은 평년에 2월 28일. */
export function anniversaryDateInYear(a: Pick<Anniversary, 'month' | 'day'>, year: number): DateStr {
  return fmtDate(year, a.month, Math.min(a.day, daysInMonth(year, a.month)));
}

/** today 이후(당일 포함) 가장 가까운 기념일 날짜 */
export function nextAnniversary(a: Pick<Anniversary, 'month' | 'day'>, today: DateStr): DateStr {
  const { y } = parseDate(today);
  const thisYear = anniversaryDateInYear(a, y);
  return compareDate(thisYear, today) >= 0 ? thisYear : anniversaryDateInYear(a, y + 1);
}

export function dday(a: Pick<Anniversary, 'month' | 'day'>, today: DateStr): number {
  return diffDays(today, nextAnniversary(a, today));
}

export function ddayLabel(n: number): string {
  return n === 0 ? 'D-DAY' : `D-${n}`;
}

/** [from, to] 범위에 알림이 울려야 하는 (기념일 날짜, 오프셋) 목록 */
export function anniversaryAlerts(a: Anniversary, from: DateStr, to: DateStr): { occDate: DateStr; alertDate: DateStr; offset: number }[] {
  const out: { occDate: DateStr; alertDate: DateStr; offset: number }[] = [];
  const maxOff = Math.max(0, ...a.offsetsDays);
  const fy = parseDate(from).y;
  const ty = parseDate(addDays(to, maxOff)).y;
  for (let y = fy; y <= ty; y++) {
    const occ = anniversaryDateInYear(a, y);
    for (const off of a.offsetsDays) {
      const alertDate = addDays(occ, -off);
      if (alertDate >= from && alertDate <= to) out.push({ occDate: occ, alertDate, offset: off });
    }
  }
  return out;
}
