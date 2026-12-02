import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

export type View = 'today' | 'calendar' | 'diet' | 'workout' | 'games' | 'records' | 'settings';
export type PlanTab = string;

export interface ModalSpec { kind: string; props?: any }

export interface Ctx {
  version: number;
  refresh: () => void;
  openModal: (m: ModalSpec) => void;
  closeModal: () => void;
  closeAllModals: () => void;
  toast: (msg: string, err?: boolean) => void;
  navigate: (v: View, tab?: PlanTab) => void;
  character: { meta: any; portraits: Record<string, string> } | null;
  reduceMotion: boolean;
}

export const AppCtx = createContext<Ctx>(null as any);
/** 겹친 대화상자 중 맨 위인지(아래 것은 숨긴 채 상태만 유지) */
export const ModalTopCtx = createContext(true);
export const useApp = () => useContext(AppCtx);

/** 데이터 조회 훅: 변경 알림(version)이 오면 다시 읽는다. */
export function useData<T>(fn: () => Promise<T>, deps: unknown[] = []): { data: T | null; error: string | null; reload: () => void } {
  const { version } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    fn().then((d) => alive && (setData(d), setError(null))).catch((e) => alive && setError(String(e.message ?? e)));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, n, ...deps]);
  return { data, error, reload: useCallback(() => setN((x) => x + 1), []) };
}

/** 저장 동작 래퍼: 오류는 토스트로 */
export function useAction() {
  const { toast } = useApp();
  return useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    try {
      const r = await fn();
      if (ok) toast(ok);
      return r;
    } catch (e: any) {
      toast(e?.message ?? String(e), true);
      return undefined;
    }
  }, [toast]);
}

export function Modal({ title, children, foot, onClose, wide }: { title: string; children: ReactNode; foot?: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const isTop = useContext(ModalTopCtx);
  const topRef = useRef(isTop);
  topRef.current = isTop;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.modal-x)');
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (!topRef.current) return;
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('input, select, textarea, button, a[href], [tabindex="0"]')].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost small modal-x" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="modal-body">{children}</div>
        {foot && <div className="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint, group }: { label: string; children: ReactNode; hint?: ReactNode; group?: boolean }) {
  // 버튼 묶음은 label로 감싸면 첫 버튼 이름이 묶음 제목이 되므로 group으로 표시한다.
  if (group) return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Scale({ value, onChange, min, max, labels, name }: { value: number | null; onChange: (v: number | null) => void; min: number; max: number; labels?: Record<number, string>; name: string }) {
  const opts = [];
  for (let i = min; i <= max; i++) opts.push(i);
  return (
    <div className="radio-row" role="group" aria-label={name}>
      {opts.map((i) => (
        <button type="button" key={i} className="chip" aria-pressed={value === i} onClick={() => onChange(value === i ? null : i)}>
          {labels?.[i] ?? i}
        </button>
      ))}
    </div>
  );
}

const I = (d: ReactNode) => (p: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className}>{d}</svg>
);
export const Icon = {
  today: I(<><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /><circle cx="9" cy="14.5" r="1" /><circle cx="13" cy="14.5" r="1" /></>),
  calendar: I(<><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4M7.5 13.5h2M11 13.5h2M14.5 13.5h2M7.5 16.5h2M11 16.5h2" /></>),
  plan: I(<><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>),
  records: I(<><path d="M5 20V13M10 20V9M15 20v-5M20 20V5" /></>),
  settings: I(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>),
  gift: I(<><rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M5 12v8h14v-8M12 8v12M12 8c-1.5-3-5-3.5-5-1.2C7 8 12 8 12 8zm0 0c1.5-3 5-3.5 5-1.2C17 8 12 8 12 8z" /></>),
  run: I(<><circle cx="14" cy="4.5" r="1.8" /><path d="M6 21l3.5-5 3 2V13l-3-2 2.5-3 3 3h3M9.5 11L7 13" /></>),
  bowl: I(<><path d="M3 11h18a9 9 0 0 1-18 0zM8 20h8M7 8c0-2 2-2 2-4M12 8c0-2 2-2 2-4M17 8c0-2 2-2 2-4" /></>),
  game: I(<><rect x="2.5" y="7" width="19" height="11" rx="5" /><path d="M7 11v3M5.5 12.5h3" /><circle cx="15.5" cy="11.5" r=".8" /><circle cx="17.5" cy="13.5" r=".8" /></>),
  todo: I(<><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>),
  bell: I(<><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" /></>),
  heart: I(<><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></>),
  plus: I(<><path d="M12 5v14M5 12h14" /></>),
  chevron: I(<><path d="M9 6l6 6-6 6" /></>),
};

/** 즉시 반영되는 체크박스(저장은 비동기로 진행) */
export function CheckBox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  const [v, setV] = useState(checked);
  useEffect(() => setV(checked), [checked]);
  return <input type="checkbox" className="check" checked={v} aria-label={label} onChange={(e) => { setV(e.target.checked); onChange(e.target.checked); }} />;
}
