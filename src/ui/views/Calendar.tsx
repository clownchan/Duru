import { KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../api';
import { Icon, useApp, useData } from '../components/common';
import { addDays, koreanDateLabel, kstDate, parseDate, WEEKDAY_KO, weekday } from '../../domain/dates';
import { CalendarEntry, cellOverflow, inMonth, monthGrid, monthLabel, shiftMonth } from '../../domain/calendar';
import { RECUR_LABEL } from '../../domain/recurrence';
import { offsetLabel } from '../../domain/reminders';
import { AnnivTab, TodosTab } from './parts';

type CalTab = 'month' | 'todos' | 'anniv';
const TABS: [CalTab, string][] = [['month', '월간'], ['todos', '할 일'], ['anniv', '기념일']];
const MAX_IN_CELL = 3;

export function Calendar({ tab, setTab }: { tab: string; setTab: (t: string) => void }) {
  const t = (TABS.some(([k]) => k === tab) ? tab : 'month') as CalTab;
  return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">캘린더</h1></header>
      <div className="tabs" role="tablist">
        {TABS.map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={t === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {t === 'month' && <MonthView />}
      {t === 'todos' && <TodosTab />}
      {t === 'anniv' && <AnnivTab />}
    </div>
  );
}

function entryLabel(e: CalendarEntry): string {
  const kind = e.kind === 'anniv' ? '기념일' : e.kind === 'todo' ? '할 일 기한' : e.time ? e.time : '종일';
  return `${kind} ${e.title}`;
}

function MonthView() {
  const { openModal, navigate } = useApp();
  const today = kstDate(Date.now());
  const t0 = parseDate(today);
  const [ym, setYm] = useState({ y: t0.y, m: t0.m });
  const [selected, setSelected] = useState(today);
  const grid = useMemo(() => monthGrid(ym.y, ym.m), [ym.y, ym.m]);
  const { data } = useData(() => call('calendar.range', grid[0], grid[41]), [grid[0]]);
  const days = data?.days ?? {};
  const gridRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef(false);

  const go = (delta: number) => {
    const n = shiftMonth(ym, delta);
    setYm(n);
    const sp = parseDate(selected);
    const day = Math.min(sp.d, new Date(Date.UTC(n.y, n.m, 0)).getUTCDate());
    setSelected(`${n.y}-${String(n.m).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  };
  const goToday = () => { setYm({ y: t0.y, m: t0.m }); setSelected(today); };
  const select = (d: string) => {
    setSelected(d);
    const p = parseDate(d);
    if (p.y !== ym.y || p.m !== ym.m) setYm({ y: p.y, m: p.m });
  };
  const addOn = (d: string) => openModal({ kind: 'event', props: { preset: { date: d } } });
  const openEntry = async (e: CalendarEntry) => {
    if (e.kind === 'event') openModal({ kind: 'event', props: { event: await call('events.get', e.id), occDate: e.date } });
    else if (e.kind === 'anniv') { const a = (await call('anniv.list')).find((x) => x.id === e.id); if (a) openModal({ kind: 'anniv', props: { anniv: a } }); }
    else { const td = (await call('todos.list')).find((x) => x.id === e.id); if (td) openModal({ kind: 'todo', props: { todo: td } }); }
  };

  // 방향키로 날짜 이동, Enter로 선택한 날짜에 일정 추가
  const onGridKey = (ev: KeyboardEvent) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (ev.key in step) { ev.preventDefault(); focusNext.current = true; select(addDays(selected, step[ev.key])); }
    else if (ev.key === 'PageUp' || ev.key === 'PageDown') { ev.preventDefault(); focusNext.current = true; go(ev.key === 'PageUp' ? -1 : 1); }
    else if (ev.key === 'Home') { ev.preventDefault(); focusNext.current = true; goToday(); }
  };
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${selected}"] .cal-date`)?.focus();
  }, [selected, ym]);

  const sel = days[selected] ?? [];
  return (
    <div className="cal-layout">
      <section className="cal-main" aria-label="월간 달력">
        <div className="cal-toolbar">
          <button className="btn" onClick={() => go(-1)} aria-label="이전 달">‹ 이전</button>
          <h2 className="cal-month" aria-live="polite">{monthLabel(ym.y, ym.m)}</h2>
          <button className="btn" onClick={() => go(1)} aria-label="다음 달">다음 ›</button>
          <button className="btn" onClick={goToday}>오늘</button>
          <span className="spacer" />
          <button className="btn primary" onClick={() => addOn(selected)}>+ 일정 추가</button>
        </div>
        <div className="cal-grid" role="grid" aria-label={`${monthLabel(ym.y, ym.m)} 달력`} ref={gridRef} onKeyDown={onGridKey}>
          <div className="cal-row cal-head" role="row">
            {WEEKDAY_KO.map((w, i) => <div key={w} role="columnheader" className={`cal-wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}`}>{w}</div>)}
          </div>
          {[0, 1, 2, 3, 4, 5].map((r) => (
            <div className="cal-row" role="row" key={r}>
              {grid.slice(r * 7, r * 7 + 7).map((d) => {
                const list = days[d] ?? [];
                const { shown, more } = cellOverflow(list, MAX_IN_CELL);
                const isToday = d === today, isSel = d === selected, other = !inMonth(d, ym.y, ym.m);
                const wd = weekday(d);
                const dayNum = parseDate(d).d;
                return (
                  <div key={d} role="gridcell" aria-selected={isSel} data-date={d}
                    className={`cal-cell${other ? ' other' : ''}${isToday ? ' today' : ''}${isSel ? ' selected' : ''}`}
                    onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('cal-fill')) select(d); }}
                    onDoubleClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('cal-fill')) addOn(d); }}>
                    <button className={`cal-date${wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''}`} tabIndex={isSel ? 0 : -1}
                      aria-label={`${koreanDateLabel(d)}${isToday ? ', 오늘' : ''}${list.length ? `, 항목 ${list.length}개` : ', 항목 없음'}${isSel ? ', 선택됨' : ''}`}
                      onClick={() => select(d)} onKeyDown={(e) => { if (e.key === 'Enter' && isSel) { e.preventDefault(); addOn(d); } }}>
                      <span className="num">{dayNum}</span>{isToday && <span className="today-tag">오늘</span>}
                    </button>
                    <ul className="cal-items">
                      {shown.map((e) => (
                        <li key={e.kind + e.id + e.date}>
                          <button className={`cal-item k-${e.kind}${e.fromGame ? ' game' : ''}${e.done ? ' done' : ''}`} tabIndex={isSel ? 0 : -1} title={entryLabel(e)} aria-label={entryLabel(e)}
                            onClick={() => { select(d); openEntry(e); }}>
                            {e.kind === 'anniv' ? <span className="mk">♥</span> : e.kind === 'todo' ? <span className="mk">☐</span> : <span className="t">{e.time ?? '종일'}</span>}
                            <span className="ttl">{e.title}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {more > 0 && <button className="cal-more" tabIndex={isSel ? 0 : -1} onClick={() => { select(d); document.getElementById('cal-detail')?.focus(); }} aria-label={`${koreanDateLabel(d)} 항목 ${more}개 더 보기`}>+{more}개</button>}
                    <div className="cal-fill" aria-hidden />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <p className="hint cal-hint">방향키로 날짜 이동 · PageUp/PageDown으로 달 이동 · 선택한 날짜에서 Enter나 빈 곳 두 번 누르기로 일정 추가 · ◆ 게임 소식에서 가져온 일정</p>
      </section>

      <aside className="cal-detail card" id="cal-detail" tabIndex={-1} aria-label="선택한 날짜">
        <div className="card-head">
          <div><h4>{koreanDateLabel(selected)}</h4><div className="card-sub">{selected === today ? '오늘' : selected < today ? '지난 날' : `${Math.round((Date.parse(selected) - Date.parse(today)) / 86400000)}일 뒤`} · 항목 {sel.length}개</div></div>
          <span className="spacer" />
          <button className="btn small primary" onClick={() => addOn(selected)}>+ 이 날짜에 일정</button>
        </div>
        {sel.length === 0 && <p className="empty">이 날짜에는 일정이 없어요.</p>}
        <ul className="list mt">
          {sel.map((e) => (
            <li key={e.kind + e.id}>
              <span className="cal-d-time">{e.kind === 'anniv' ? '기념일' : e.kind === 'todo' ? '기한' : e.time ?? '종일'}</span>
              <div className="grow">
                <div className={e.done ? 'done-text' : ''}>{e.title}</div>
                <div className="meta">
                  {e.recur !== 'none' && (e.recur === 'yearly-anniv' ? '매년 반복' : RECUR_LABEL[e.recur])}
                  {e.remindOffsets.length > 0 && `${e.recur !== 'none' ? ' · ' : ''}알림 ${e.remindOffsets.map(offsetLabel).join(', ')}`}
                </div>
              </div>
              {e.fromGame && <span className="chip navy">게임 소식</span>}
              {e.kind === 'todo' && <span className="chip">{e.done ? '완료' : '할 일'}</span>}
              <button className="btn ghost small" onClick={() => openEntry(e)} aria-label={`${e.title} 자세히·편집`}>편집</button>
            </li>
          ))}
        </ul>
        <div className="card-actions">
          <button className="btn small ghost" onClick={() => openModal({ kind: 'todo', props: { preset: { dueDate: selected } } })}>+ 이 날짜 기한 할 일</button>
          <button className="btn small ghost" onClick={() => navigate('calendar', 'anniv')}><Icon.gift className="icon" /> 기념일 관리</button>
        </div>
        <p className="hint mt">모든 시각은 한국 시간(KST) 기준이에요.</p>
      </aside>
    </div>
  );
}
