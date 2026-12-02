// 렌더러 → 메인 프로세스 호출. 렌더러는 DB나 네트워크에 직접 접근하지 않는다.
import type { DuruApi, ApiMethod } from '../services/api';

type Fn<M extends ApiMethod> = DuruApi[M] extends (...a: any[]) => any ? DuruApi[M] : never;

interface Bridge {
  call(method: string, ...args: unknown[]): Promise<{ ok: true; result: any } | { ok: false; error: string }>;
  onChanged(cb: () => void): () => void;
  onNavigate(cb: (t: string) => void): () => void;
}

declare global {
  interface Window { duru: Bridge }
}

export class ApiError extends Error {}

export async function call<M extends ApiMethod>(method: M, ...args: Parameters<Fn<M>>): Promise<Awaited<ReturnType<Fn<M>>>> {
  const r = await window.duru.call(method, ...args);
  if (!r.ok) throw new ApiError(r.error);
  return r.result;
}

/** 메인 프로세스 전용 기능(창·파일·외부 링크) */
export async function callMain<T = any>(method: string, ...args: unknown[]): Promise<T> {
  const r = await window.duru.call(method, ...args);
  if (!r.ok) throw new ApiError(r.error);
  return r.result;
}

export const openExternal = (url: string) => callMain('app.openExternal', url);
