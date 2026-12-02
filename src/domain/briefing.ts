// 두루 브리핑: 저장된 기록과 시간·상황으로 대사와 표정을 고르는 로컬 규칙.
// 정렬: 임박한 일정·마감 > 시간대별 체크인 > 일반 소식. 상단 대사는 하나만 고른다.
import { DateStr, kstHour, kstToEpoch, koreanTimeLabel, TimeStr } from './dates';

export type Expression = 'default' | 'focus' | 'empathy' | 'joy' | 'relaxed';
export type ActionTarget = 'event.add' | 'checkin' | 'workout' | 'meal.add' | 'todo.focus' | 'games' | 'anniv' | 'records' | 'plan';

export interface BriefingAction { label: string; target: ActionTarget }
export interface BriefingLine { priority: number; expression: Expression; headline: string; line: string; action: BriefingAction; reason: string }

export interface BriefingInput {
  now: number;
  today: DateStr;
  occurrences: { title: string; date: DateStr; time: TimeStr | null }[]; // 오늘 일정
  todos: { title: string; done: boolean; dueDate: DateStr | null }[];
  anniversaries: { title: string; dday: number }[];
  checkinToday: { fatigue: number | null; sleepHours: number | null } | null;
  workoutToday: { name: string; status: string } | null;
  mealsToday: number;
  gameEndingSoon: { game: string; title: string; endsAt: number }[];
  newGameItems: number;
  eveningTime: TimeStr;
}

export function buildBriefing(i: BriefingInput): { top: BriefingLine; others: BriefingLine[] } {
  const c: BriefingLine[] = [];
  const hour = kstHour(i.now);
  const greeting = hour < 5 ? '늦은 밤이에요.' : hour < 11 ? '좋은 아침!' : hour < 17 ? '좋은 오후예요.' : '좋은 저녁이에요.';

  // 1. 임박한 일정 (2시간 이내)
  const upcoming = i.occurrences
    .filter((o) => o.time)
    .map((o) => ({ ...o, at: kstToEpoch(o.date, o.time!) }))
    .filter((o) => o.at >= i.now)
    .sort((a, b) => a.at - b.at);
  const next = upcoming[0];
  if (next && next.at - i.now <= 2 * 3600000) {
    const mins = Math.round((next.at - i.now) / 60000);
    c.push({ priority: 100 - mins / 10, expression: 'focus', headline: '곧 일정이 있어요.', line: `${mins <= 1 ? '지금' : `${mins}분 뒤`} '${next.title}'(${koreanTimeLabel(next.time!)})이 있어요.`, action: { label: '일정 추가', target: 'event.add' }, reason: '2시간 안의 일정' });
  }
  // 2. 오늘 마감 할 일
  const dueToday = i.todos.filter((t) => !t.done && t.dueDate && t.dueDate <= i.today);
  if (dueToday.length) {
    c.push({ priority: 90, expression: 'focus', headline: '오늘까지인 할 일이 있어요.', line: `'${dueToday[0].title}'${dueToday.length > 1 ? ` 외 ${dueToday.length - 1}개` : ''}가 오늘 마감이에요.`, action: { label: '할 일 보기', target: 'todo.focus' }, reason: '기한이 오늘이거나 지난 할 일' });
  }
  // 3. 게임 이벤트 마감 (24시간 이내, 원문에서 확인된 시각만)
  const ending = i.gameEndingSoon.filter((g) => g.endsAt > i.now && g.endsAt - i.now <= 24 * 3600000).sort((a, b) => a.endsAt - b.endsAt)[0];
  if (ending) {
    c.push({ priority: 80, expression: 'focus', headline: '이벤트 마감이 다가와요.', line: `${ending.game} '${ending.title}'이 오늘 안에 끝나요.`, action: { label: '게임 소식', target: 'games' }, reason: '24시간 안에 끝나는 이벤트' });
  }
  // 4. 기념일 (7일 이내)
  const ann = [...i.anniversaries].filter((a) => a.dday <= 7).sort((a, b) => a.dday - b.dday)[0];
  if (ann) {
    c.push({ priority: ann.dday === 0 ? 85 : 70 - ann.dday, expression: 'focus', headline: ann.dday === 0 ? '오늘은 기념일이에요.' : `기념일 D-${ann.dday}`, line: ann.dday === 0 ? `오늘은 '${ann.title}'이에요.` : `'${ann.title}'까지 ${ann.dday}일 남았어요. 준비할 일을 확인해 볼까요?`, action: { label: '기념일 보기', target: 'anniv' }, reason: '7일 안의 기념일' });
  }
  // 5. 피로 → 배려
  const ck = i.checkinToday;
  if (ck && ((ck.fatigue != null && ck.fatigue >= 4) || (ck.sleepHours != null && ck.sleepHours < 5.5))) {
    c.push({ priority: 60, expression: 'empathy', headline: '오늘은 조금 쉬어 가요.', line: i.workoutToday && i.workoutToday.status === 'planned' ? `피곤하다고 했으니 '${i.workoutToday.name}'은 짧게 하거나 쉬어도 괜찮아요.` : '피곤한 날엔 일정을 가볍게 잡아도 괜찮아요.', action: { label: '운동 조정', target: 'workout' }, reason: '오늘 체크인의 피로·수면' });
  }
  // 6. 시간대별 체크인
  const [eh] = i.eveningTime.split(':').map(Number);
  if (hour >= Math.min(eh, 20) || hour < 3) {
    if (!ck) c.push({ priority: 50, expression: 'relaxed', headline: greeting, line: '오늘 하루 어땠어? 컨디션을 남겨 두면 내일 운동을 맞춰 줄게.', action: { label: '컨디션 체크', target: 'checkin' }, reason: '저녁 체크인' });
    else if (i.mealsToday === 0) c.push({ priority: 45, expression: 'relaxed', headline: greeting, line: '오늘 식사를 기록해 둘까요?', action: { label: '식사 기록', target: 'meal.add' }, reason: '저녁 식사 기록' });
  } else if (hour >= 5 && hour < 11) {
    const n = i.occurrences.length;
    c.push({ priority: 40, expression: 'default', headline: greeting, line: next ? `${koreanTimeLabel(next.time!)}에 '${next.title}'이 있어.` : n ? `오늘 일정이 ${n}개 있어요.` : '오늘은 비어 있는 날이에요. 할 일을 하나 정해 볼까요?', action: { label: ck ? '일정 추가' : '컨디션 체크', target: ck ? 'event.add' : 'checkin' }, reason: '아침 브리핑' });
  }
  // 7. 운동 예정
  if (i.workoutToday && i.workoutToday.status === 'planned') {
    c.push({ priority: 35, expression: 'default', headline: '오늘 운동이 있어요.', line: `'${i.workoutToday.name}' 예정이에요. 상황에 맞게 조정할 수 있어요.`, action: { label: '운동 보기', target: 'workout' }, reason: '오늘 루틴' });
  }
  // 8. 일반 소식·완료
  if (i.newGameItems > 0) c.push({ priority: 20, expression: 'joy', headline: '새 게임 소식!', line: `관심 게임 소식이 ${i.newGameItems}건 들어왔어요.`, action: { label: '게임 소식', target: 'games' }, reason: '새 게임 소식' });
  if (i.todos.length && i.todos.every((t) => t.done)) c.push({ priority: 25, expression: 'joy', headline: '할 일을 모두 끝냈어요!', line: '오늘 할 일을 전부 마쳤어요. 수고했어요.', action: { label: '일정 추가', target: 'event.add' }, reason: '할 일 완료' });

  c.push({ priority: 0, expression: 'default', headline: greeting, line: next ? `다음 일정은 ${koreanTimeLabel(next.time!)} '${next.title}'이에요.` : '오늘 계획을 같이 정리해 볼까요?', action: { label: '일정 추가', target: 'event.add' }, reason: '기본' });
  c.sort((a, b) => b.priority - a.priority);
  return { top: c[0], others: c.slice(1).filter((x) => x.priority > 0) };
}
