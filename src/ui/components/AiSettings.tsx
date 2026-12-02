import { useState } from 'react';
import { call, callMain } from '../api';
import { Field, useAction, useData } from './common';

/** 공지 AI 요약 설정: 무엇을 보내는지 먼저 보여 주고, 확인해야 켤 수 있다. */
export function AiSettings() {
  const act = useAction();
  const st = useData(() => call('ai.status'));
  const models = useData(() => callMain<{ id: string; label: string }[]>('ai.models'));
  const [key, setKey] = useState('');
  const [consent, setConsent] = useState(false);
  const [test, setTest] = useState<string | null>(null);
  const s = st.data;
  if (!s) return null;
  return (
    <div className="card" id="ai-settings">
      <h2 className="section-title">게임 공지 AI 요약 <span className={`chip ${s.enabled ? 'navy' : ''}`}>{s.enabled ? '켜짐' : '꺼짐'}</span></h2>
      <div className="notice">
        <strong>보내는 것</strong>: 공식 게임 공지의 게임 이름, 제목, 게시일, 공지 본문 텍스트만 Anthropic(Claude) API로 보내요.<br />
        <strong>보내지 않는 것</strong>: 일정, 할 일, 기념일, 체중, 식사, 컨디션, 운동 기록, 설정 등 이 PC의 개인 데이터.<br />
        요약은 원문 버전마다 한 번만 만들고 이 PC에 저장해요. 마감 시각은 원문에 시간대까지 적힌 것만 앱이 다시 확인해 보여 주고, 일정은 직접 확인해야 등록돼요. 요금은 입력한 키의 계정에 청구돼요.
      </div>
      <Field label="API 키" hint={s.hasKey ? '키가 OS 보안 저장소로 암호화돼 저장돼 있어요. 키는 화면·로그에 다시 보이지 않아요.' : 'console.anthropic.com에서 만든 키를 넣어 주세요. OS 보안 저장소로 암호화해 이 PC에만 저장해요.'}>
        <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={s.hasKey ? '저장됨 (바꾸려면 새 키 입력)' : 'sk-ant-…'} />
      </Field>
      <div className="row">
        <button className="btn small" disabled={!key.trim()} onClick={async () => { if (await act(() => callMain('ai.setKey', key), '키를 저장했어요.')) { setKey(''); st.reload(); } }}>키 저장</button>
        {s.hasKey && <button className="btn small ghost" onClick={async () => { await act(() => callMain('ai.clearKey'), '키를 지웠어요.'); st.reload(); setTest(null); }}>키 삭제</button>}
        {s.hasKey && <button className="btn small" onClick={async () => { setTest('확인 중…'); const r = await act(() => callMain<{ model: string; sample: string }>('ai.testKey')); setTest(r ? `연결됨(${r.model}) · 예시 요약: ${r.sample}` : null); }}>연결 확인(예시 공지로 실제 요청 1회)</button>}
      </div>
      {test && <p className="hint">{test}</p>}
      <Field label="모델">
        <select value={s.model} onChange={(e) => act(async () => { const r = await call('ai.configure', { model: e.target.value }); st.reload(); return r; })}>
          {(models.data ?? [{ id: s.model, label: s.model }]).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </Field>
      {!s.enabled && !s.consentAt && <label className="row"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> 위에 적힌 공지 텍스트만 외부 AI로 보낸다는 것을 확인했어요</label>}
      <div className="card-actions">
        {s.enabled
          ? <button className="btn" onClick={() => act(async () => { const r = await call('ai.configure', { enabled: false }); st.reload(); return r; }, 'AI 요약을 껐어요. 저장된 요약은 그대로 보여요.')}>AI 요약 끄기</button>
          : <button className="btn primary" disabled={!s.consentAt && !consent} onClick={() => act(async () => { const r = await call('ai.configure', { enabled: true, consent }); st.reload(); return r; }, s.hasKey ? 'AI 요약을 켰어요. 다음 갱신부터 새 공지를 요약해요.' : 'AI 요약을 켰어요. 키를 넣으면 동작해요.')}>AI 요약 켜기</button>}
      </div>
      <p className="hint">꺼져 있거나 키가 없거나 요청이 실패해도 게임 소식은 원문 발췌·원문 링크로 그대로 보여요.</p>
    </div>
  );
}
