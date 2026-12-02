import { useEffect, useState } from 'react';
import { call, callMain } from '../api';
import { Field, useAction, useApp, useData } from '../components/common';
import { ProfileEditor } from '../components/forms';
import { AiSettings } from '../components/AiSettings';
import type { AppSettings } from '../../storage/db';
import { FEB29_RULE } from '../../domain/anniversary';
import { fmtKst } from '../../domain/games';

export function Settings() {
  const act = useAction();
  const { toast } = useApp();
  const { data } = useData(() => call('settings.get'));
  const info = useData(() => callMain<{ version: string; dataDir: string; dbPath: string; platform: string }>('app.info'));
  const [s, setS] = useState<AppSettings | null>(null);
  useEffect(() => { if (data) setS(data); }, [data]);
  if (!s) return <div className="page">불러오는 중…</div>;
  const set = (p: Partial<AppSettings>) => setS({ ...s, ...p });
  const save = () => act(() => call('settings.update', {
    briefingMorning: s.briefingMorning, briefingEvening: s.briefingEvening, dnd: s.dnd, closeToTray: s.closeToTray, reduceMotion: s.reduceMotion, gameRefreshTime: s.gameRefreshTime, profile: s.profile,
  }), '설정을 저장했어요.');
  return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">설정</h1><span className="spacer" /><button className="btn primary lg" onClick={save}>저장</button></header>
      <div className="grid-2">
        <div>
          <div className="card">
            <h2 className="section-title">브리핑과 알림</h2>
            <div className="row">
              <Field label="아침 브리핑"><input type="time" value={s.briefingMorning} onChange={(e) => set({ briefingMorning: e.target.value })} /></Field>
              <Field label="저녁 체크인"><input type="time" value={s.briefingEvening} onChange={(e) => set({ briefingEvening: e.target.value })} /></Field>
            </div>
            <label className="row"><input type="checkbox" checked={s.dnd.enabled} onChange={(e) => set({ dnd: { ...s.dnd, enabled: e.target.checked } })} /> 방해 금지 시간 사용</label>
            <div className="row mt">
              <Field label="시작"><input type="time" value={s.dnd.start} disabled={!s.dnd.enabled} onChange={(e) => set({ dnd: { ...s.dnd, start: e.target.value } })} /></Field>
              <Field label="끝"><input type="time" value={s.dnd.end} disabled={!s.dnd.enabled} onChange={(e) => set({ dnd: { ...s.dnd, end: e.target.value } })} /></Field>
            </div>
            <p className="hint">방해 금지 중 알림은 팝업 없이 앱 안 ‘놓친 알림’에 남겨요. 앱이 완전히 종료된 동안의 실시간 알림은 지원하지 않고, 다시 열면 앱 안에서 보여 드려요. 시간은 모두 한국 시간(KST) 기준이에요.</p>
            <p className="hint">기념일: {FEB29_RULE}</p>
            <button className="btn small" onClick={async () => { const ok = await callMain('app.testNotification'); if (!ok) toast('이 환경에서는 시스템 알림을 지원하지 않아요.', true); }}>알림 테스트</button>
          </div>
          <div className="card">
            <h2 className="section-title">창과 실행</h2>
            <label className="row"><input type="checkbox" checked={s.closeToTray} onChange={(e) => set({ closeToTray: e.target.checked })} /> 창을 닫으면 트레이로 전환(알림 유지)</label>
            <label className="row mt"><input type="checkbox" checked={s.autoLaunch} onChange={(e) => act(async () => { const r = await callMain<AppSettings>('app.setAutoLaunch', e.target.checked); setS({ ...s, autoLaunch: r.autoLaunch }); return r; }, e.target.checked ? 'Windows 시작 시 트레이로 실행해요.' : '자동 실행을 껐어요.')} /> Windows 시작 시 자동 실행(트레이)</label>
            <label className="row mt"><input type="checkbox" checked={s.reduceMotion} onChange={(e) => set({ reduceMotion: e.target.checked })} /> 브리핑 전환 효과 끄기</label>
          </div>
          <div className="card">
            <h2 className="section-title">게임 소식</h2>
            <Field label="하루 한 번 자동 갱신 시각" hint="이 시각에 꺼져 있었다면 다음 실행 때 갱신해요. 실패해도 이전 소식은 남겨요."><input type="time" value={s.gameRefreshTime} onChange={(e) => set({ gameRefreshTime: e.target.value })} /></Field>
            <p className="hint">마지막 전체 갱신: {s.lastGameRefreshAt ? fmtKst(s.lastGameRefreshAt) : '없음'}</p>
          </div>
          <AiSettings />
          <div className="card">
            <h2 className="section-title">로컬 백업·복원</h2>
            <p className="hint">모든 데이터는 이 PC의 앱 데이터 폴더에만 있어요. 매일 자동 백업을 7개까지 보관해요.</p>
            <p className="hint" style={{ wordBreak: 'break-all' }}>{info.data?.dbPath}</p>
            <div className="card-actions">
              <button className="btn" onClick={() => act(async () => { const p = await callMain<string | null>('backup.export'); if (p) toast(`백업을 저장했어요: ${p}`); return p; })}>백업 파일 저장</button>
              <button className="btn" onClick={() => act(async () => { const p = await callMain<string | null>('backup.restore'); if (p) toast('복원했어요. 복원 전 데이터는 backups 폴더에 남겨 뒀어요.'); return p; })}>백업에서 복원</button>
              <button className="btn ghost" onClick={() => callMain('app.openDataDir')}>데이터 폴더 열기</button>
            </div>
          </div>
        </div>
        <div className="card">
          <h2 className="section-title">운동 프로필</h2>
          <ProfileEditor value={s.profile} onChange={(p) => set({ profile: p })} />
          <button className="btn primary mt" onClick={save}>저장</button>
        </div>
      </div>
      <p className="hint mt">Duru {info.data?.version} · 데이터는 이 PC에만 저장돼요. 게임 공지 AI 요약을 켠 경우에만 공개 공지 텍스트를 외부 AI로 보내요.</p>
    </div>
  );
}
