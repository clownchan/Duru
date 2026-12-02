import initSqlJs from 'sql.js';
import { Store } from '../src/storage/db';
import { DuruApi } from '../src/services/api';
import type { FetchText } from '../src/services/collector';
import { kstToEpoch } from '../src/domain/dates';

let SQLp: ReturnType<typeof initSqlJs> | null = null;
export const getSQL = () => (SQLp ??= initSqlJs());

export async function makeApi(nowIso: [string, string] = ['2026-12-03', '08:00'], fetchText?: FetchText) {
  const SQL = await getSQL();
  let saved: Uint8Array | null = null;
  const store = Store.create(SQL, null, (d) => { saved = d; });
  const clock = { now: kstToEpoch(nowIso[0], nowIso[1]) };
  const api = new DuruApi(store, { now: () => clock.now, fetchText: fetchText ?? (async () => { throw new Error('offline'); }) });
  return { SQL, store, api, clock, saved: () => saved };
}
