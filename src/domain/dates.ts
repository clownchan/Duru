// 날짜 유틸리티. 앱의 기준 시간대는 한국 시간(KST, UTC+9, 일광절약 없음)이다.
// 날짜는 'YYYY-MM-DD', 시각은 'HH:mm' 문자열로 다루고, 순간(instant)은 epoch ms로 다룬다.

export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
export type DateStr = string; // YYYY-MM-DD
export type TimeStr = string; // HH:mm

const pad = (n: number) => String(n).padStart(2, '0');

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function isValidTime(s: string): boolean {
  if (!/^\d{2}:\d{2}$/.test(s)) return false;
  const [h, m] = s.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** epoch ms → KST 날짜 */
export function kstDate(ms: number): DateStr {
  const d = new Date(ms + KST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** epoch ms → KST 시각 */
export function kstTime(ms: number): TimeStr {
  const d = new Date(ms + KST_OFFSET_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function kstHour(ms: number): number {
  return new Date(ms + KST_OFFSET_MS).getUTCHours();
}

/** KST 날짜+시각 → epoch ms */
export function kstToEpoch(date: DateStr, time: TimeStr = '00:00'): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - KST_OFFSET_MS;
}

export function parseDate(s: DateStr): { y: number; m: number; d: number } {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

export function fmtDate(y: number, m: number, d: number): DateStr {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function addDays(s: DateStr, n: number): DateStr {
  const { y, m, d } = parseDate(s);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return fmtDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** b - a (일) */
export function diffDays(a: DateStr, b: DateStr): number {
  const pa = parseDate(a), pb = parseDate(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

/** 0=일 ... 6=토 */
export function weekday(s: DateStr): number {
  const { y, m, d } = parseDate(s);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function koreanDateLabel(s: DateStr): string {
  const { m, d } = parseDate(s);
  return `${m}월 ${d}일 ${WEEKDAY_KO[weekday(s)]}요일`;
}

export function koreanTimeLabel(t: TimeStr): string {
  const [h, m] = t.split(':').map(Number);
  const ampm = h < 12 ? '오전' : '오후';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${ampm} ${hh}시` : `${ampm} ${hh}시 ${m}분`;
}

/** 범위 [from, to] 의 날짜 목록 */
export function dateRange(from: DateStr, to: DateStr): DateStr[] {
  const out: DateStr[] = [];
  for (let cur = from; cur <= to; cur = addDays(cur, 1)) out.push(cur);
  return out;
}

export function compareDate(a: DateStr, b: DateStr): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
