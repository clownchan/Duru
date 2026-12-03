// 로컬 저장소: SQLite(sql.js, WebAssembly). 버전이 있는 스키마와 마이그레이션을 쓴다.
// 데이터 파일은 앱 전용 데이터 디렉터리에 저장되며 저장소에 포함되지 않는다.
import type { Database, SqlJsStatic } from 'sql.js';
import type { Anniversary } from '../domain/anniversary';
import type { CalendarEvent } from '../domain/recurrence';
import type { DeliveryStatus, DndSetting, ReminderSlot, CustomReminder } from '../domain/reminders';
import type { Checkin, ExerciseItem, Profile, Routine, WorkoutDay, DayStatus } from '../domain/workout';
import type { Meal, MealSlot } from '../domain/meals';
import type { Game, GameItem, GameSource, SourceStatus, SourceType, Category } from '../domain/games';
import { CalorieTarget, EMPTY_NUTRITION_PROFILE, Food, NutritionProfile, NutritionSnapshot } from '../domain/nutrition';
import { searchKey } from '../domain/foodImport';
import { SEED_GAMES, SEED_REV, SEED_V2_UPDATES, SEED_V3_GAME_URLS, SEED_V3_RENDER } from './seed';

export const SCHEMA_VERSION = 2;

const MIGRATIONS: Record<number, string> = {
  1: `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE events (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, date TEXT NOT NULL, time TEXT, duration_min INTEGER NOT NULL DEFAULT 60,
    note TEXT NOT NULL DEFAULT '', recur TEXT NOT NULL DEFAULT 'none', recur_until TEXT, remind_offsets TEXT NOT NULL DEFAULT '[]',
    exceptions TEXT NOT NULL DEFAULT '[]', game_item_id TEXT, created_at INTEGER NOT NULL
  );
  CREATE TABLE todos (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, due_date TEXT, done_at INTEGER,
    anniversary_id TEXT, created_at INTEGER NOT NULL
  );
  CREATE TABLE anniversaries (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, month INTEGER NOT NULL, day INTEGER NOT NULL,
    offsets_days TEXT NOT NULL DEFAULT '[7,1,0]', remind_time TEXT NOT NULL DEFAULT '09:00', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
  );
  CREATE TABLE custom_reminders (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, ref_kind TEXT, ref_id TEXT, created_at INTEGER NOT NULL);
  CREATE TABLE reminder_log (
    key TEXT PRIMARY KEY, kind TEXT NOT NULL, ref_id TEXT NOT NULL, fire_at INTEGER NOT NULL, status TEXT NOT NULL,
    title TEXT NOT NULL, body TEXT NOT NULL, recorded_at INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE weights (date TEXT PRIMARY KEY, kg REAL NOT NULL);
  CREATE TABLE checkins (date TEXT PRIMARY KEY, sleep_hours REAL, fatigue INTEGER, mood INTEGER, soreness INTEGER, note TEXT NOT NULL DEFAULT '');
  CREATE TABLE routines (id TEXT PRIMARY KEY, name TEXT NOT NULL, days TEXT NOT NULL, items TEXT NOT NULL, source TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
  CREATE TABLE workout_days (date TEXT NOT NULL, routine_id TEXT NOT NULL, status TEXT NOT NULL, items_override TEXT, rpe INTEGER, PRIMARY KEY (date, routine_id));
  CREATE TABLE meals (id TEXT PRIMARY KEY, date TEXT NOT NULL, slot TEXT NOT NULL, name TEXT NOT NULL, portion TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', skipped INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE INDEX meals_date ON meals(date);
  CREATE TABLE meal_plans (id TEXT PRIMARY KEY, date TEXT NOT NULL, slot TEXT NOT NULL, name TEXT NOT NULL, portion TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
  CREATE TABLE favorite_menus (id TEXT PRIMARY KEY, name TEXT NOT NULL, slot TEXT, tags TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL);
  CREATE TABLE games (id TEXT PRIMARY KEY, name TEXT NOT NULL, official_url TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, builtin INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE game_sources (
    id TEXT PRIMARY KEY, game_id TEXT NOT NULL, type TEXT NOT NULL, url TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '',
    last_status TEXT NOT NULL DEFAULT 'never', last_message TEXT NOT NULL DEFAULT '', last_checked_at INTEGER, last_ok_at INTEGER
  );
  CREATE TABLE game_items (
    id TEXT PRIMARY KEY, source_id TEXT, game_id TEXT NOT NULL, ext_id TEXT, norm_url TEXT, url TEXT, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL, published_at INTEGER, starts_at INTEGER, ends_at INTEGER, time_text TEXT, manual INTEGER NOT NULL DEFAULT 0, fetched_at INTEGER NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX game_items_ext ON game_items(source_id, ext_id) WHERE source_id IS NOT NULL AND ext_id IS NOT NULL;
  CREATE UNIQUE INDEX game_items_url ON game_items(norm_url) WHERE norm_url IS NOT NULL;
  `,
  // v2 (0.2.0): 식단 영양 스냅샷·식품 색인, 공지 본문·AI 요약 캐시, 오늘만 하는 운동.
  // 기존 식사 기록의 nutrition은 NULL(미확인)로 남는다. 0으로 채우지 않는다.
  2: `
  ALTER TABLE meals ADD COLUMN nutrition TEXT;
  CREATE TABLE foods (
    key TEXT PRIMARY KEY, dataset TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, maker TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
    basis_label TEXT NOT NULL DEFAULT '', basis_amount REAL, basis_unit TEXT, serving_label TEXT NOT NULL DEFAULT '', serving_amount REAL,
    kcal REAL, carb REAL, protein REAL, fat REAL, sugar REAL, sodium REAL, source_name TEXT NOT NULL DEFAULT '', data_date TEXT NOT NULL DEFAULT '',
    search TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX foods_dataset ON foods(dataset);
  CREATE TABLE food_favorites (food_key TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
  ALTER TABLE game_items ADD COLUMN body TEXT;
  CREATE TABLE ai_summaries (
    item_id TEXT NOT NULL, content_hash TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, summary TEXT NOT NULL,
    deadline_at INTEGER, deadline_text TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (item_id, content_hash)
  );
  CREATE TABLE workout_sessions (
    id TEXT PRIMARY KEY, date TEXT NOT NULL, name TEXT NOT NULL, items TEXT NOT NULL, source TEXT NOT NULL, reasons TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'planned', rpe INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX workout_sessions_date ON workout_sessions(date);
  `,
};

export interface AppSettings {
  onboarded: boolean;
  briefingMorning: string;
  briefingEvening: string;
  dnd: DndSetting;
  closeToTray: boolean;
  autoLaunch: boolean;
  reduceMotion: boolean;
  gameRefreshTime: string;
  lastScanAt: number;
  lastGameRefreshAt: number;
  profile: Profile;
  /** v2: 에너지 추정용 프로필 */
  nutrition: NutritionProfile;
  /** v2: 사용자가 확정한 하루 섭취 목표. 체중이 바뀌어도 자동으로 바뀌지 않는다. */
  calorieTarget: CalorieTarget | null;
  /** v2: 가져온 식품 DB 정보 */
  foodDb: { fileName: string; importedAt: number; count: number; dataDate: string; encoding: string } | null;
  /** v2: 공지 AI 요약 (기본 꺼짐) */
  ai: { enabled: boolean; provider: 'anthropic'; model: string; consentAt: number | null };
}

export const DEFAULT_SETTINGS: AppSettings = {
  onboarded: false,
  briefingMorning: '08:00',
  briefingEvening: '21:00',
  dnd: { enabled: false, start: '23:00', end: '07:00' },
  closeToTray: true,
  autoLaunch: false,
  reduceMotion: false,
  gameRefreshTime: '09:00',
  lastScanAt: 0,
  lastGameRefreshAt: 0,
  profile: { heightCm: null, goal: null, experience: null, availableDays: [], minutesPerSession: null, equipment: [], avoidTags: [] },
  nutrition: EMPTY_NUTRITION_PROFILE,
  calorieTarget: null,
  foodDb: null,
  ai: { enabled: false, provider: 'anthropic', model: 'claude-opus-5-5', consentAt: null },
};

type Row = Record<string, any>;
const J = (v: unknown) => JSON.stringify(v);
const P = <T>(s: string | null | undefined, d: T): T => {
  if (s == null) return d;
  try { return JSON.parse(s) as T; } catch { return d; }
};

export function newId(prefix = ''): string {
  const r = Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${r}`;
}

export class Store {
  private inTx = 0;
  constructor(public db: Database, private persist: (data: Uint8Array) => void = () => {}) {}

  static create(SQL: SqlJsStatic, data: Uint8Array | null, persist?: (data: Uint8Array) => void): Store {
    const db = data ? new SQL.Database(data) : new SQL.Database();
    const s = new Store(db, persist);
    s.migrate();
    return s;
  }

  /** 파일이 Duru DB인지, 호환되는 버전인지 */
  static inspect(SQL: SqlJsStatic, data: Uint8Array): { ok: boolean; version: number; reason?: string } {
    let db: Database | null = null;
    try {
      db = new SQL.Database(data);
      const r = db.exec(`SELECT value FROM meta WHERE key='schema_version'`);
      const v = Number(r[0]?.values[0]?.[0] ?? 0);
      if (!v) return { ok: false, version: 0, reason: 'Duru 백업 파일이 아니에요.' };
      if (v > SCHEMA_VERSION) return { ok: false, version: v, reason: '더 새 버전의 앱에서 만든 백업이에요.' };
      return { ok: true, version: v };
    } catch {
      return { ok: false, version: 0, reason: '파일을 읽을 수 없어요.' };
    } finally {
      db?.close();
    }
  }

  get version(): number {
    try {
      const r = this.db.exec(`SELECT value FROM meta WHERE key='schema_version'`);
      return Number(r[0]?.values[0]?.[0] ?? 0);
    } catch {
      return 0;
    }
  }

  migrate() {
    this.db.run('PRAGMA foreign_keys = ON;');
    let v = this.version;
    if (v > SCHEMA_VERSION) throw new Error(`DB 스키마(${v})가 앱(${SCHEMA_VERSION})보다 새로워요.`);
    this.tx(() => {
      while (v < SCHEMA_VERSION) {
        v += 1;
        this.db.exec(MIGRATIONS[v]);
        this.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?)`, [String(v)]);
        if (v === 1) this.seed();
        if (v === 2) this.seedV2();
      }
      this.seedRevisions();
    });
  }

  /** 스키마는 그대로 두고 기본 출처만 보강한다(meta.seed_rev로 한 번만). 새 DB는 이미 최신 기본값이라 바뀌는 게 없다. */
  private seedRevisions() {
    const r = this.db.exec(`SELECT value FROM meta WHERE key='seed_rev'`);
    const rev = Number(r[0]?.values[0]?.[0] ?? 0);
    if (rev >= SEED_REV) return;
    if (rev < 3) {
      for (const u of SEED_V3_RENDER) {
        this.db.run(`UPDATE game_sources SET type='rendered', url=?, note=?, last_status='never', last_message='' WHERE id=? AND type='link' AND url=?`, [u.url, u.note, u.id, u.oldUrl]);
      }
      for (const g of SEED_V3_GAME_URLS) this.db.run(`UPDATE games SET official_url=? WHERE id=? AND official_url=?`, [g.url, g.id, g.oldUrl]);
    }
    this.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('seed_rev', ?)`, [String(SEED_REV)]);
  }

  private seed() {
    SEED_GAMES.forEach((g, i) => {
      this.db.run(`INSERT INTO games(id,name,official_url,enabled,builtin,sort) VALUES (?,?,?,1,1,?)`, [g.id, g.name, g.officialUrl, i]);
      for (const s of g.sources) {
        this.db.run(`INSERT INTO game_sources(id,game_id,type,url,enabled,note,last_status) VALUES (?,?,?,?,1,?,?)`, [s.id, g.id, s.type, s.url, s.note, s.type === 'link' ? 'link' : 'never']);
      }
    });
  }

  /** v2: 공식 공지 목록 보강. 사용자가 바꾼 주소는 건드리지 않는다. */
  private seedV2() {
    for (const u of SEED_V2_UPDATES) {
      if (u.kind === 'source-add') {
        if (this.one('SELECT 1 FROM games WHERE id=?', [u.gameId])) {
          this.db.run(`INSERT OR IGNORE INTO game_sources(id,game_id,type,url,enabled,note,last_status) VALUES (?,?,?,?,1,?,?)`, [u.id, u.gameId, u.type, u.url, u.note, 'never']);
        }
      } else if (u.kind === 'source-url') {
        this.db.run(`UPDATE game_sources SET url=?, note=? WHERE id=? AND url=?`, [u.url, u.note, u.id, u.oldUrl]);
      } else {
        this.db.run(`UPDATE games SET official_url=? WHERE id=? AND official_url=?`, [u.url, u.id, u.oldUrl]);
      }
    }
  }

  export(): Uint8Array {
    return this.db.export();
  }

  tx<T>(fn: () => T): T {
    if (this.inTx) return fn();
    this.inTx++;
    this.db.run('BEGIN');
    try {
      const r = fn();
      this.db.run('COMMIT');
      this.inTx--;
      this.persist(this.db.export());
      return r;
    } catch (e) {
      try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      this.inTx--;
      throw e;
    }
  }

  all(sql: string, params: any[] = []): Row[] {
    const st = this.db.prepare(sql);
    try {
      st.bind(params);
      const out: Row[] = [];
      while (st.step()) out.push(st.getAsObject());
      return out;
    } finally {
      st.free();
    }
  }

  one(sql: string, params: any[] = []): Row | null {
    return this.all(sql, params)[0] ?? null;
  }

  run(sql: string, params: any[] = []): number {
    this.db.run(sql, params);
    return this.db.getRowsModified();
  }

  // ---------- 설정 ----------
  getSettings(): AppSettings {
    const rows = this.all('SELECT key, value FROM settings');
    const s: any = structuredClone(DEFAULT_SETTINGS);
    for (const r of rows) s[r.key] = P(r.value, s[r.key]);
    s.profile = { ...DEFAULT_SETTINGS.profile, ...s.profile };
    s.dnd = { ...DEFAULT_SETTINGS.dnd, ...s.dnd };
    s.nutrition = { ...DEFAULT_SETTINGS.nutrition, ...s.nutrition };
    s.ai = { ...DEFAULT_SETTINGS.ai, ...s.ai };
    return s;
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.tx(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (!(k in DEFAULT_SETTINGS)) continue;
        this.run('INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)', [k, J(v)]);
      }
    });
    return this.getSettings();
  }

  // ---------- 일정 ----------
  private mapEvent(r: Row): CalendarEvent {
    return {
      id: r.id, title: r.title, date: r.date, time: r.time ?? null, durationMin: r.duration_min, note: r.note, recur: r.recur,
      recurUntil: r.recur_until ?? null, remindOffsets: P(r.remind_offsets, []), exceptions: P(r.exceptions, []), gameItemId: r.game_item_id ?? null,
    };
  }
  listEvents(): CalendarEvent[] {
    return this.all('SELECT * FROM events ORDER BY date, time').map((r) => this.mapEvent(r));
  }
  getEvent(id: string): CalendarEvent | null {
    const r = this.one('SELECT * FROM events WHERE id=?', [id]);
    return r ? this.mapEvent(r) : null;
  }
  saveEvent(e: CalendarEvent) {
    this.tx(() => {
      this.run(
        `INSERT INTO events(id,title,date,time,duration_min,note,recur,recur_until,remind_offsets,exceptions,game_item_id,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title,date=excluded.date,time=excluded.time,duration_min=excluded.duration_min,note=excluded.note,
         recur=excluded.recur,recur_until=excluded.recur_until,remind_offsets=excluded.remind_offsets,exceptions=excluded.exceptions,game_item_id=excluded.game_item_id`,
        [e.id, e.title, e.date, e.time, e.durationMin, e.note, e.recur, e.recurUntil, J(e.remindOffsets), J(e.exceptions), e.gameItemId ?? null, Date.now()],
      );
    });
  }
  deleteEvent(id: string) {
    this.tx(() => this.run('DELETE FROM events WHERE id=?', [id]));
  }

  // ---------- 할 일 ----------
  listTodos(): { id: string; title: string; done: boolean; dueDate: string | null; doneAt: number | null; anniversaryId: string | null; createdAt: number }[] {
    return this.all(`SELECT * FROM todos ORDER BY done, COALESCE(due_date, '9999'), created_at`).map((r) => ({
      id: r.id, title: r.title, done: !!r.done, dueDate: r.due_date ?? null, doneAt: r.done_at ?? null, anniversaryId: r.anniversary_id ?? null, createdAt: r.created_at,
    }));
  }
  saveTodo(t: { id: string; title: string; done: boolean; dueDate: string | null; anniversaryId?: string | null }) {
    this.tx(() => {
      const prev = this.one('SELECT done, done_at, created_at FROM todos WHERE id=?', [t.id]);
      const doneAt = t.done ? (prev?.done ? prev.done_at : Date.now()) : null;
      this.run(
        `INSERT OR REPLACE INTO todos(id,title,done,due_date,done_at,anniversary_id,created_at) VALUES (?,?,?,?,?,?,?)`,
        [t.id, t.title, t.done ? 1 : 0, t.dueDate, doneAt, t.anniversaryId ?? null, prev?.created_at ?? Date.now()],
      );
    });
  }
  deleteTodo(id: string) {
    this.tx(() => this.run('DELETE FROM todos WHERE id=?', [id]));
  }

  // ---------- 기념일 ----------
  listAnniversaries(): Anniversary[] {
    return this.all('SELECT * FROM anniversaries ORDER BY month, day').map((r) => ({
      id: r.id, title: r.title, month: r.month, day: r.day, offsetsDays: P(r.offsets_days, [7, 1, 0]), remindTime: r.remind_time, note: r.note,
    }));
  }
  saveAnniversary(a: Anniversary) {
    this.tx(() => {
      this.run(
        `INSERT INTO anniversaries(id,title,month,day,offsets_days,remind_time,note,created_at) VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title,month=excluded.month,day=excluded.day,offsets_days=excluded.offsets_days,remind_time=excluded.remind_time,note=excluded.note`,
        [a.id, a.title, a.month, a.day, J(a.offsetsDays), a.remindTime, a.note, Date.now()],
      );
    });
  }
  deleteAnniversary(id: string) {
    this.tx(() => {
      this.run('DELETE FROM anniversaries WHERE id=?', [id]);
      this.run('DELETE FROM todos WHERE anniversary_id=?', [id]);
    });
  }

  // ---------- 알림 ----------
  listCustomReminders(): (CustomReminder & { refKind: string | null; refId: string | null })[] {
    return this.all('SELECT * FROM custom_reminders ORDER BY at').map((r) => ({ id: r.id, title: r.title, body: r.body, at: r.at, refKind: r.ref_kind, refId: r.ref_id }));
  }
  saveCustomReminder(c: CustomReminder & { refKind?: string | null; refId?: string | null }) {
    this.tx(() => this.run('INSERT OR REPLACE INTO custom_reminders(id,title,body,at,ref_kind,ref_id,created_at) VALUES (?,?,?,?,?,?,?)', [c.id, c.title, c.body, c.at, c.refKind ?? null, c.refId ?? null, Date.now()]));
  }
  deleteCustomReminder(id: string) {
    this.tx(() => this.run('DELETE FROM custom_reminders WHERE id=?', [id]));
  }
  /** 발송 이력 기록. 이미 같은 key가 있으면 false. 커밋과 파일 저장 후에 반환한다. */
  tryRecordReminder(slot: Pick<ReminderSlot, 'key' | 'kind' | 'refId' | 'fireAt' | 'title' | 'body'>, status: DeliveryStatus | 'briefing', now: number): boolean {
    return this.tx(() =>
      this.run(
        `INSERT OR IGNORE INTO reminder_log(key,kind,ref_id,fire_at,status,title,body,recorded_at,seen) VALUES (?,?,?,?,?,?,?,?,?)`,
        [slot.key, slot.kind, slot.refId, slot.fireAt, status, slot.title, slot.body, now, status === 'sent' ? 1 : 0],
      ) > 0,
    );
  }
  hasReminder(key: string): boolean {
    return !!this.one('SELECT 1 FROM reminder_log WHERE key=?', [key]);
  }
  listReminderLog(sinceMs: number): { key: string; kind: string; refId: string; fireAt: number; status: string; title: string; body: string; seen: boolean }[] {
    return this.all('SELECT * FROM reminder_log WHERE fire_at >= ? ORDER BY fire_at DESC LIMIT 200', [sinceMs]).map((r) => ({
      key: r.key, kind: r.kind, refId: r.ref_id, fireAt: r.fire_at, status: r.status, title: r.title, body: r.body, seen: !!r.seen,
    }));
  }
  markRemindersSeen(keys: string[]) {
    this.tx(() => keys.forEach((k) => this.run('UPDATE reminder_log SET seen=1 WHERE key=?', [k])));
  }

  // ---------- 몸 상태 ----------
  listWeights(from: string, to: string): { date: string; kg: number }[] {
    return this.all('SELECT * FROM weights WHERE date BETWEEN ? AND ? ORDER BY date', [from, to]).map((r) => ({ date: r.date, kg: r.kg }));
  }
  latestWeight(): { date: string; kg: number } | null {
    const r = this.one('SELECT * FROM weights ORDER BY date DESC LIMIT 1');
    return r ? { date: r.date, kg: r.kg } : null;
  }
  setWeight(date: string, kg: number | null) {
    this.tx(() => {
      if (kg == null) this.run('DELETE FROM weights WHERE date=?', [date]);
      else this.run('INSERT OR REPLACE INTO weights(date,kg) VALUES (?,?)', [date, kg]);
    });
  }
  listCheckins(from: string, to: string): Checkin[] {
    return this.all('SELECT * FROM checkins WHERE date BETWEEN ? AND ? ORDER BY date', [from, to]).map((r) => ({
      date: r.date, sleepHours: r.sleep_hours ?? null, fatigue: r.fatigue ?? null, mood: r.mood ?? null, soreness: r.soreness ?? null, note: r.note,
    }));
  }
  setCheckin(c: Checkin) {
    this.tx(() => this.run('INSERT OR REPLACE INTO checkins(date,sleep_hours,fatigue,mood,soreness,note) VALUES (?,?,?,?,?,?)', [c.date, c.sleepHours, c.fatigue, c.mood, c.soreness, c.note ?? '']));
  }
  deleteCheckin(date: string) {
    this.tx(() => this.run('DELETE FROM checkins WHERE date=?', [date]));
  }

  // ---------- 운동 ----------
  listRoutines(): Routine[] {
    return this.all('SELECT * FROM routines ORDER BY created_at').map((r) => ({
      id: r.id, name: r.name, days: P(r.days, []), items: P<ExerciseItem[]>(r.items, []), source: r.source, note: r.note, active: !!r.active,
    }));
  }
  saveRoutine(r: Routine) {
    this.tx(() => {
      const prev = this.one('SELECT created_at FROM routines WHERE id=?', [r.id]);
      this.run('INSERT OR REPLACE INTO routines(id,name,days,items,source,note,active,created_at) VALUES (?,?,?,?,?,?,?,?)', [r.id, r.name, J(r.days), J(r.items), r.source, r.note, r.active ? 1 : 0, prev?.created_at ?? Date.now()]);
    });
  }
  deleteRoutine(id: string) {
    this.tx(() => {
      this.run('DELETE FROM routines WHERE id=?', [id]);
      this.run('DELETE FROM workout_days WHERE routine_id=?', [id]);
    });
  }
  listWorkoutDays(from: string, to: string): WorkoutDay[] {
    return this.all('SELECT * FROM workout_days WHERE date BETWEEN ? AND ? ORDER BY date', [from, to]).map((r) => ({
      date: r.date, routineId: r.routine_id, status: r.status as DayStatus, itemsOverride: P(r.items_override, null), rpe: r.rpe ?? null,
    }));
  }
  setWorkoutDay(d: WorkoutDay) {
    this.tx(() => this.run('INSERT OR REPLACE INTO workout_days(date,routine_id,status,items_override,rpe) VALUES (?,?,?,?,?)', [d.date, d.routineId, d.status, d.itemsOverride ? J(d.itemsOverride) : null, d.rpe]));
  }
  clearWorkoutDay(date: string, routineId: string) {
    this.tx(() => this.run('DELETE FROM workout_days WHERE date=? AND routine_id=?', [date, routineId]));
  }

  // ---------- 식사 ----------
  listMeals(from: string, to: string): Meal[] {
    return this.all('SELECT * FROM meals WHERE date BETWEEN ? AND ? ORDER BY date, slot, created_at', [from, to]).map((r) => ({
      id: r.id, date: r.date, slot: r.slot as MealSlot, name: r.name, portion: r.portion, tags: P(r.tags, []), skipped: !!r.skipped,
      nutrition: P<NutritionSnapshot | null>(r.nutrition, null),
    }));
  }
  saveMeal(m: Meal) {
    this.tx(() => {
      const prev = this.one('SELECT created_at FROM meals WHERE id=?', [m.id]);
      this.run('INSERT OR REPLACE INTO meals(id,date,slot,name,portion,tags,skipped,created_at,nutrition) VALUES (?,?,?,?,?,?,?,?,?)', [m.id, m.date, m.slot, m.name, m.portion, J(m.tags), m.skipped ? 1 : 0, prev?.created_at ?? Date.now(), m.nutrition ? J(m.nutrition) : null]);
    });
  }
  deleteMeal(id: string) {
    this.tx(() => this.run('DELETE FROM meals WHERE id=?', [id]));
  }
  listMealPlans(from: string, to: string): { id: string; date: string; slot: MealSlot; name: string; portion: string }[] {
    return this.all('SELECT * FROM meal_plans WHERE date BETWEEN ? AND ? ORDER BY date, slot', [from, to]).map((r) => ({ id: r.id, date: r.date, slot: r.slot, name: r.name, portion: r.portion }));
  }
  saveMealPlan(p: { id: string; date: string; slot: MealSlot; name: string; portion: string }) {
    this.tx(() => this.run('INSERT OR REPLACE INTO meal_plans(id,date,slot,name,portion,created_at) VALUES (?,?,?,?,?,?)', [p.id, p.date, p.slot, p.name, p.portion, Date.now()]));
  }
  deleteMealPlan(id: string) {
    this.tx(() => this.run('DELETE FROM meal_plans WHERE id=?', [id]));
  }
  listFavorites(): { id: string; name: string; slot: MealSlot | null; tags: string[] }[] {
    return this.all('SELECT * FROM favorite_menus ORDER BY name').map((r) => ({ id: r.id, name: r.name, slot: r.slot ?? null, tags: P(r.tags, []) }));
  }
  saveFavorite(f: { id: string; name: string; slot: MealSlot | null; tags: string[] }) {
    this.tx(() => this.run('INSERT OR REPLACE INTO favorite_menus(id,name,slot,tags,created_at) VALUES (?,?,?,?,?)', [f.id, f.name, f.slot, J(f.tags), Date.now()]));
  }
  deleteFavorite(id: string) {
    this.tx(() => this.run('DELETE FROM favorite_menus WHERE id=?', [id]));
  }

  // ---------- 게임 ----------
  listGames(): Game[] {
    return this.all('SELECT * FROM games ORDER BY sort, name').map((r) => ({ id: r.id, name: r.name, officialUrl: r.official_url, enabled: !!r.enabled, builtin: !!r.builtin, sort: r.sort }));
  }
  saveGame(g: Omit<Game, 'sort' | 'builtin'> & { sort?: number; builtin?: boolean }) {
    this.tx(() => {
      const prev = this.one('SELECT sort, builtin FROM games WHERE id=?', [g.id]);
      const sort = g.sort ?? prev?.sort ?? Number(this.one('SELECT COALESCE(MAX(sort),0)+1 AS n FROM games')?.n ?? 0);
      this.run('INSERT OR REPLACE INTO games(id,name,official_url,enabled,builtin,sort) VALUES (?,?,?,?,?,?)', [g.id, g.name, g.officialUrl, g.enabled ? 1 : 0, prev?.builtin ?? (g.builtin ? 1 : 0), sort]);
    });
  }
  deleteGame(id: string) {
    this.tx(() => {
      this.run('DELETE FROM game_items WHERE game_id=?', [id]);
      this.run('DELETE FROM game_sources WHERE game_id=?', [id]);
      this.run('DELETE FROM games WHERE id=?', [id]);
    });
  }
  private mapSource(r: Row): GameSource {
    return {
      id: r.id, gameId: r.game_id, type: r.type as SourceType, url: r.url, enabled: !!r.enabled, note: r.note,
      lastStatus: r.last_status as SourceStatus, lastMessage: r.last_message, lastCheckedAt: r.last_checked_at ?? null, lastOkAt: r.last_ok_at ?? null,
    };
  }
  listSources(): GameSource[] {
    return this.all('SELECT * FROM game_sources ORDER BY game_id, id').map((r) => this.mapSource(r));
  }
  getSource(id: string): GameSource | null {
    const r = this.one('SELECT * FROM game_sources WHERE id=?', [id]);
    return r ? this.mapSource(r) : null;
  }
  saveSource(s: Pick<GameSource, 'id' | 'gameId' | 'type' | 'url' | 'enabled' | 'note'>) {
    this.tx(() => {
      const prev = this.one('SELECT * FROM game_sources WHERE id=?', [s.id]);
      const changed = !prev || prev.type !== s.type || prev.url !== s.url;
      this.run(
        `INSERT OR REPLACE INTO game_sources(id,game_id,type,url,enabled,note,last_status,last_message,last_checked_at,last_ok_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [s.id, s.gameId, s.type, s.url, s.enabled ? 1 : 0, s.note, changed ? (s.type === 'link' ? 'link' : 'never') : prev!.last_status, changed ? '' : prev!.last_message, changed ? null : prev!.last_checked_at, changed ? null : prev!.last_ok_at],
      );
    });
  }
  deleteSource(id: string) {
    this.tx(() => {
      this.run('DELETE FROM game_sources WHERE id=?', [id]);
      this.run('UPDATE game_items SET source_id=NULL WHERE source_id=?', [id]);
    });
  }
  setSourceStatus(id: string, status: SourceStatus, message: string, now: number) {
    this.tx(() => this.run(`UPDATE game_sources SET last_status=?, last_message=?, last_checked_at=?, last_ok_at=CASE WHEN ? IN ('ok','empty') THEN ? ELSE last_ok_at END WHERE id=?`, [status, message, now, status, now, id]));
  }
  private mapItem(r: Row): GameItem {
    return {
      id: r.id, sourceId: r.source_id ?? null, gameId: r.game_id, extId: r.ext_id ?? null, normUrl: r.norm_url ?? null, url: r.url ?? null, title: r.title, summary: r.summary,
      category: r.category as Category, publishedAt: r.published_at ?? null, startsAt: r.starts_at ?? null, endsAt: r.ends_at ?? null, timeText: r.time_text ?? null, manual: !!r.manual, fetchedAt: r.fetched_at,
      body: r.body ?? null,
    };
  }
  listGameItems(limit = 300): GameItem[] {
    return this.all('SELECT * FROM game_items WHERE hidden=0 ORDER BY COALESCE(published_at, fetched_at) DESC LIMIT ?', [limit]).map((r) => this.mapItem(r));
  }
  getGameItem(id: string): GameItem | null {
    const r = this.one('SELECT * FROM game_items WHERE id=?', [id]);
    return r ? this.mapItem(r) : null;
  }
  /** 중복(같은 소스의 같은 공지 ID 또는 같은 정규화 URL)은 무시한다. 새로 들어간 수를 반환한다. */
  insertGameItems(items: GameItem[]): number {
    return this.tx(() => {
      let n = 0;
      for (const i of items) {
        const existing = (i.normUrl ? this.one('SELECT id, body FROM game_items WHERE norm_url=?', [i.normUrl]) : null)
          ?? (i.sourceId && i.extId ? this.one('SELECT id, body FROM game_items WHERE source_id=? AND ext_id=?', [i.sourceId, i.extId]) : null);
        if (existing) {
          // 같은 글: 새 항목으로 넣지 않고, 본문이 바뀌었으면 본문만 갱신(요약은 원문 버전별로 다시 만든다)
          if (i.body && i.body !== existing.body) this.run('UPDATE game_items SET body=?, title=? WHERE id=?', [i.body, i.title, existing.id]);
          continue;
        }
        n += this.run(
          `INSERT OR IGNORE INTO game_items(id,source_id,game_id,ext_id,norm_url,url,title,summary,category,published_at,starts_at,ends_at,time_text,manual,fetched_at,body)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [i.id, i.sourceId, i.gameId, i.extId, i.normUrl, i.url, i.title, i.summary, i.category, i.publishedAt, i.startsAt, i.endsAt, i.timeText, i.manual ? 1 : 0, i.fetchedAt, i.body ?? null],
        );
      }
      return n;
    });
  }
  updateGameItem(i: GameItem) {
    this.tx(() => this.run('UPDATE game_items SET title=?, summary=?, category=?, url=?, norm_url=?, starts_at=?, ends_at=?, time_text=?, published_at=? WHERE id=?', [i.title, i.summary, i.category, i.url, i.normUrl, i.startsAt, i.endsAt, i.timeText, i.publishedAt, i.id]));
  }
  hideGameItem(id: string) {
    this.tx(() => this.run('UPDATE game_items SET hidden=1 WHERE id=?', [id]));
  }
  deleteGameItem(id: string) {
    this.tx(() => this.run('DELETE FROM game_items WHERE id=?', [id]));
  }
  // ---------- 식품 색인 (v2) ----------
  private mapFood(r: Row): Food {
    return {
      key: r.key, dataset: r.dataset, code: r.code, name: r.name, maker: r.maker, category: r.category, basisLabel: r.basis_label,
      basisAmount: r.basis_amount ?? null, basisUnit: r.basis_unit ?? null, servingLabel: r.serving_label, servingAmount: r.serving_amount ?? null,
      kcal: r.kcal ?? null, carb: r.carb ?? null, protein: r.protein ?? null, fat: r.fat ?? null, sugar: r.sugar ?? null, sodium: r.sodium ?? null,
      sourceName: r.source_name, dataDate: r.data_date,
    };
  }
  /** 공식 파일을 다시 가져오면 그 데이터셋만 통째로 바꾼다(직접 입력한 식품은 그대로). */
  replaceFoods(dataset: 'mfds', foods: Food[]) {
    this.tx(() => {
      this.run('DELETE FROM foods WHERE dataset=?', [dataset]);
      const st = this.db.prepare(`INSERT OR REPLACE INTO foods(key,dataset,code,name,maker,category,basis_label,basis_amount,basis_unit,serving_label,serving_amount,kcal,carb,protein,fat,sugar,sodium,source_name,data_date,search,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      const now = Date.now();
      try {
        for (const f of foods) st.run(this.foodRow(f, now));
      } finally { st.free(); }
    });
  }
  private foodRow(f: Food, now: number) {
    return [f.key, f.dataset, f.code, f.name, f.maker, f.category, f.basisLabel, f.basisAmount, f.basisUnit, f.servingLabel, f.servingAmount, f.kcal, f.carb, f.protein, f.fat, f.sugar, f.sodium, f.sourceName, f.dataDate, searchKey(`${f.name} ${f.maker}`), now];
  }
  saveFood(f: Food) {
    this.tx(() => this.run(`INSERT OR REPLACE INTO foods(key,dataset,code,name,maker,category,basis_label,basis_amount,basis_unit,serving_label,serving_amount,kcal,carb,protein,fat,sugar,sodium,source_name,data_date,search,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, this.foodRow(f, Date.now())));
  }
  deleteFood(key: string) { this.tx(() => { this.run('DELETE FROM foods WHERE key=?', [key]); this.run('DELETE FROM food_favorites WHERE food_key=?', [key]); }); }
  getFood(key: string): Food | null { const r = this.one('SELECT * FROM foods WHERE key=?', [key]); return r ? this.mapFood(r) : null; }
  countFoods(dataset?: string): number { return Number(this.one(dataset ? 'SELECT COUNT(*) n FROM foods WHERE dataset=?' : 'SELECT COUNT(*) n FROM foods', dataset ? [dataset] : [])?.n ?? 0); }
  /** 이름 검색: 앞부분 일치 → 짧은 이름 순 */
  searchFoods(q: string, limit = 30): Food[] {
    const k = searchKey(q);
    if (!k) return [];
    const like = `%${k.replace(/[%_]/g, '')}%`;
    return this.all(`SELECT * FROM foods WHERE search LIKE ? ORDER BY CASE WHEN search LIKE ? THEN 0 ELSE 1 END, dataset='manual' DESC, length(name), name LIMIT ?`, [like, `${k}%`, limit]).map((r) => this.mapFood(r));
  }
  listManualFoods(): Food[] { return this.all(`SELECT * FROM foods WHERE dataset='manual' ORDER BY name`).map((r) => this.mapFood(r)); }
  listFavoriteFoods(): Food[] {
    return this.all('SELECT f.* FROM food_favorites v JOIN foods f ON f.key=v.food_key ORDER BY v.created_at DESC').map((r) => this.mapFood(r));
  }
  setFoodFavorite(key: string, on: boolean) {
    this.tx(() => on ? this.run('INSERT OR IGNORE INTO food_favorites(food_key, created_at) VALUES (?,?)', [key, Date.now()]) : this.run('DELETE FROM food_favorites WHERE food_key=?', [key]));
  }
  favoriteFoodKeys(): string[] { return this.all('SELECT food_key FROM food_favorites ORDER BY created_at DESC').map((r) => r.food_key); }
  /** 최근 기록한 식품 키(스냅샷의 foodKey 기준) */
  recentFoodKeys(limit = 12): string[] {
    const rows = this.all(`SELECT nutrition FROM meals WHERE nutrition IS NOT NULL ORDER BY date DESC, created_at DESC LIMIT 200`);
    const keys: string[] = [];
    for (const r of rows) { const k = P<NutritionSnapshot | null>(r.nutrition, null)?.foodKey; if (k && !keys.includes(k)) keys.push(k); if (keys.length >= limit) break; }
    return keys;
  }
  /** 최근 기록한 식품(스냅샷의 foodKey 기준, 아직 색인에 남아 있는 것만) */
  recentFoods(limit = 12): Food[] {
    const rows = this.all(`SELECT nutrition FROM meals WHERE nutrition IS NOT NULL ORDER BY date DESC, created_at DESC LIMIT 200`);
    const keys: string[] = [];
    for (const r of rows) { const k = P<NutritionSnapshot | null>(r.nutrition, null)?.foodKey; if (k && !keys.includes(k)) keys.push(k); if (keys.length >= limit) break; }
    return keys.map((k) => this.getFood(k)).filter((f): f is Food => !!f);
  }

  // ---------- 오늘만 하는 운동 (v2) ----------
  listSessions(from: string, to: string): { id: string; date: string; name: string; items: ExerciseItem[]; source: string; reasons: string[]; status: DayStatus; rpe: number | null }[] {
    return this.all('SELECT * FROM workout_sessions WHERE date BETWEEN ? AND ? ORDER BY date, created_at', [from, to]).map((r) => ({ id: r.id, date: r.date, name: r.name, items: P(r.items, []), source: r.source, reasons: P(r.reasons, []), status: r.status, rpe: r.rpe ?? null }));
  }
  saveSession(x: { id: string; date: string; name: string; items: ExerciseItem[]; source: string; reasons: string[]; status: DayStatus; rpe: number | null }) {
    this.tx(() => {
      const prev = this.one('SELECT created_at FROM workout_sessions WHERE id=?', [x.id]);
      this.run('INSERT OR REPLACE INTO workout_sessions(id,date,name,items,source,reasons,status,rpe,created_at) VALUES (?,?,?,?,?,?,?,?,?)', [x.id, x.date, x.name, J(x.items), x.source, J(x.reasons), x.status, x.rpe, prev?.created_at ?? Date.now()]);
    });
  }
  deleteSession(id: string) { this.tx(() => this.run('DELETE FROM workout_sessions WHERE id=?', [id])); }

  // ---------- 공지 본문·AI 요약 캐시 (v2) ----------
  setItemBody(id: string, body: string | null) { this.tx(() => this.run('UPDATE game_items SET body=? WHERE id=?', [body, id])); }
  getItemBody(id: string): string | null { return (this.one('SELECT body FROM game_items WHERE id=?', [id])?.body as string | null) ?? null; }
  getSummary(itemId: string, hash: string): { summary: string; deadlineAt: number | null; deadlineText: string | null; provider: string; model: string; createdAt: number } | null {
    const r = this.one('SELECT * FROM ai_summaries WHERE item_id=? AND content_hash=?', [itemId, hash]);
    return r ? { summary: r.summary, deadlineAt: r.deadline_at ?? null, deadlineText: r.deadline_text ?? null, provider: r.provider, model: r.model, createdAt: r.created_at } : null;
  }
  latestSummaries(): Map<string, { hash: string; summary: string; deadlineAt: number | null; deadlineText: string | null; model: string }> {
    const m = new Map();
    for (const r of this.all('SELECT * FROM ai_summaries ORDER BY created_at')) m.set(r.item_id, { hash: r.content_hash, summary: r.summary, deadlineAt: r.deadline_at ?? null, deadlineText: r.deadline_text ?? null, model: r.model });
    return m;
  }
  saveSummary(x: { itemId: string; hash: string; provider: string; model: string; summary: string; deadlineAt: number | null; deadlineText: string | null }) {
    this.tx(() => this.run('INSERT OR REPLACE INTO ai_summaries(item_id,content_hash,provider,model,summary,deadline_at,deadline_text,created_at) VALUES (?,?,?,?,?,?,?,?)', [x.itemId, x.hash, x.provider, x.model, x.summary, x.deadlineAt, x.deadlineText, Date.now()]));
  }

}
