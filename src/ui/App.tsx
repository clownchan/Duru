import { useCallback, useEffect, useMemo, useState } from 'react';
import { call, callMain } from './api';
import { AppCtx, Ctx, Icon, ModalSpec, PlanTab, View } from './components/common';
import { useModalRenderer } from './components/forms';
import { Today } from './views/Today';
import { Plan } from './views/Plan';
import { Records } from './views/Records';
import { Settings } from './views/Settings';
import { Games } from './views/Games';

const NAV: [View, string, keyof typeof Icon][] = [['today', '오늘', 'today'], ['plan', '계획', 'plan'], ['records', '기록', 'records'], ['settings', '설정', 'settings']];

export function App() {
  const [view, setView] = useState<View>('today');
  const [planTab, setPlanTab] = useState<PlanTab>('events');
  const [version, setVersion] = useState(0);
  const [modals, setModals] = useState<ModalSpec[]>([]);
  const [toasts, setToasts] = useState<{ id: number; msg: string; err?: boolean }[]>([]);
  const [character, setCharacter] = useState<Ctx['character']>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const renderers = useModalRenderer();

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const toast = useCallback((msg: string, err?: boolean) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, err }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), err ? 6000 : 3200);
  }, []);
  const openModal = useCallback((m: ModalSpec) => setModals((s) => [...s, m]), []);
  const closeModal = useCallback(() => setModals((s) => s.slice(0, -1)), []);
  const closeAllModals = useCallback(() => setModals([]), []);
  const navigate = useCallback((v: View, tab?: PlanTab) => { setModals([]); setView(v); if (tab) setPlanTab(tab); }, []);

  const handleTarget = useCallback((t: string) => {
    if (t === 'event.add') openModal({ kind: 'event' });
    else if (t === 'checkin') openModal({ kind: 'checkin' });
    else if (t === 'meal.add') openModal({ kind: 'meal' });
    else if (t === 'anniv') navigate('plan', 'anniv');
    else if (['today', 'plan', 'records', 'settings', 'games'].includes(t)) navigate(t as View);
  }, [openModal, navigate]);

  useEffect(() => {
    callMain('app.character').then(setCharacter).catch(() => setCharacter(null));
    call('settings.get').then((s) => { setReduceMotion(s.reduceMotion); if (!s.onboarded) openModal({ kind: 'onboarding' }); });
    const off1 = window.duru.onChanged(() => refresh());
    const off2 = window.duru.onNavigate(handleTarget);
    // 날짜 경계: 자정이 지나면 화면을 다시 읽는다
    const t = setInterval(refresh, 60_000);
    return () => { off1(); off2(); clearInterval(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { call('settings.get').then((s) => setReduceMotion(s.reduceMotion)); }, [version]);

  // 키보드: Alt+1~4 화면 이동, Ctrl+N 일정 추가, Ctrl+Shift+M 식사 기록
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modals.length) return;
      if (e.altKey && /^[1-4]$/.test(e.key)) { e.preventDefault(); navigate(NAV[+e.key - 1][0]); }
      else if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); openModal({ kind: 'event' }); }
      else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); openModal({ kind: 'meal' }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modals.length, navigate, openModal]);

  const ctx = useMemo<Ctx>(() => ({ version, refresh, openModal, closeModal, closeAllModals, toast, navigate, character, reduceMotion }), [version, refresh, openModal, closeModal, closeAllModals, toast, navigate, character, reduceMotion]);
  const top = modals[modals.length - 1];
  const TopModal = top ? renderers[top.kind] : null;

  return (
    <AppCtx.Provider value={ctx}>
      <div className="app">
        <nav className="sidebar" aria-label="주 메뉴">
          <div className="brand">Duru</div>
          <div className="brand-stroke" />
          {NAV.map(([v, label, icon], i) => {
            const I = Icon[icon];
            return (
              <button key={v} className="nav-btn" aria-current={view === v || (v === 'today' && view === 'games') ? 'page' : undefined} onClick={() => navigate(v)} title={`${label} (Alt+${i + 1})`}>
                <I /> {label}
              </button>
            );
          })}
          <div className="sidebar-foot">
            <button onClick={() => openModal({ kind: 'event' })}>+ 일정 추가 <span style={{ float: 'right', opacity: .6 }}>Ctrl+N</span></button>
            <button onClick={() => openModal({ kind: 'checkin' })}>컨디션 기록</button>
            <button onClick={() => openModal({ kind: 'meal' })}>식사 기록</button>
            <button onClick={() => navigate('games')}>게임 브리핑</button>
            <div>로컬 저장 · KST</div>
          </div>
        </nav>
        <main className="main">
          {view === 'today' && <Today />}
          {view === 'plan' && <Plan tab={planTab} setTab={setPlanTab} />}
          {view === 'records' && <Records />}
          {view === 'settings' && <Settings />}
          {view === 'games' && <Games />}
        </main>
      </div>
      {TopModal && <TopModal key={modals.length} {...(top!.props ?? {})} />}
      <div className="toast-wrap" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast${t.err ? ' err' : ''}`}>{t.msg}</div>)}
      </div>
    </AppCtx.Provider>
  );
}
