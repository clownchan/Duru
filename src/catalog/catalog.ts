// 공식 식품 카탈로그: 식약처 음식·가공식품 DB를 담는 별도 SQLite 파일(food-catalog.sqlite).
// 개인 기록 DB(duru.sqlite)와 분리해 둔다: 35만 건이 넘는 카탈로그가 식사 기록을 저장할 때마다 함께 쓰이지 않게 하고,
// 새 파일로 갱신하다 실패해도 기존 카탈로그와 식사 기록이 그대로 남게 한다.
import type { Database, SqlJsStatic } from 'sql.js';
import type { Food } from '../domain/nutrition';
import { searchKey } from '../domain/foodImport';

export const CATALOG_SCHEMA = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS foods (
  key TEXT PRIMARY KEY, kind_code TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT '', maker TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
  basis_label TEXT NOT NULL DEFAULT '', basis_amount REAL, basis_unit TEXT,
  serving_label TEXT NOT NULL DEFAULT '', serving_amount REAL, total_label TEXT NOT NULL DEFAULT '', total_amount REAL,
  kcal REAL, carb REAL, protein REAL, fat REAL, sugar REAL, sodium REAL,
  source_name TEXT NOT NULL DEFAULT '', data_date TEXT NOT NULL DEFAULT '',
  nkey TEXT NOT NULL, search TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS foods_nkey ON foods(nkey);
CREATE INDEX IF NOT EXISTS foods_kind ON foods(kind_code);
CREATE TABLE IF NOT EXISTS imports (
  kind_code TEXT PRIMARY KEY, kind TEXT NOT NULL, file_name TEXT NOT NULL, file_size INTEGER NOT NULL, imported_at INTEGER NOT NULL,
  rows INTEGER NOT NULL, imported INTEGER NOT NULL, skipped INTEGER NOT NULL, reasons TEXT NOT NULL DEFAULT '{}', base_date TEXT NOT NULL DEFAULT ''
);
`;

export interface CatalogImportInfo {
  kindCode: string; kind: string; fileName: string; fileSize: number; importedAt: number;
  rows: number; imported: number; skipped: number; reasons: Record<string, number>; baseDate: string; count: number;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export class FoodCatalog {
  constructor(public db: Database) {
    db.exec(SCHEMA);
    db.run(`INSERT OR REPLACE INTO meta(key,value) VALUES ('schema', ?)`, [String(CATALOG_SCHEMA)]);
  }

  static open(SQL: SqlJsStatic, data: Uint8Array | null): FoodCatalog {
    return new FoodCatalog(data ? new SQL.Database(data) : new SQL.Database());
  }

  /** 파일이 카탈로그인지 확인(손상됐으면 false) */
  static check(SQL: SqlJsStatic, data: Uint8Array): boolean {
    let db: Database | null = null;
    try {
      db = new SQL.Database(data);
      const r = db.exec(`SELECT value FROM meta WHERE key='schema'`);
      return Number(r[0]?.values[0]?.[0] ?? 0) >= 1 && !!db.exec('SELECT COUNT(*) FROM foods');
    } catch { return false; } finally { db?.close(); }
  }

  close() { this.db.close(); }
  export(): Uint8Array { return this.db.export(); }

  private all(sql: string, params: unknown[] = []): Row[] {
    const st = this.db.prepare(sql);
    try {
      st.bind(params as never);
      const out: Row[] = [];
      while (st.step()) out.push(st.getAsObject());
      return out;
    } finally { st.free(); }
  }

  private map(r: Row): Food {
    return {
      key: r.key, dataset: 'kfind', code: r.code, name: r.name, maker: r.maker, category: r.category,
      basisLabel: r.basis_label, basisAmount: r.basis_amount ?? null, basisUnit: r.basis_unit ?? null,
      servingLabel: r.serving_label, servingAmount: r.serving_amount ?? null,
      kcal: r.kcal ?? null, carb: r.carb ?? null, protein: r.protein ?? null, fat: r.fat ?? null, sugar: r.sugar ?? null, sodium: r.sodium ?? null,
      sourceName: r.source_name, dataDate: r.data_date, kind: r.kind, origin: r.origin, totalLabel: r.total_label, totalAmount: r.total_amount ?? null,
    };
  }

  count(kindCode?: string): number {
    const r = this.all(kindCode ? 'SELECT COUNT(*) n FROM foods WHERE kind_code=?' : 'SELECT COUNT(*) n FROM foods', kindCode ? [kindCode] : []);
    return Number(r[0]?.n ?? 0);
  }

  get(key: string): Food | null {
    const r = this.all('SELECT * FROM foods WHERE key=?', [key])[0];
    return r ? this.map(r) : null;
  }

  imports(): CatalogImportInfo[] {
    return this.all('SELECT i.*, (SELECT COUNT(*) FROM foods f WHERE f.kind_code=i.kind_code) AS cnt FROM imports i ORDER BY kind_code').map((r) => ({
      kindCode: r.kind_code, kind: r.kind, fileName: r.file_name, fileSize: r.file_size, importedAt: r.imported_at, rows: r.rows,
      imported: r.imported, skipped: r.skipped, reasons: JSON.parse(r.reasons || '{}'), baseDate: r.base_date, count: Number(r.cnt),
    }));
  }

  /**
   * 이름(과 브랜드) 검색. 공백으로 나눈 낱말이 모두 들어간 항목을 찾고,
   * 이름이 정확히 같은 것 → 이름이 그 말로 시작하는 것 → 이름에 들어간 것 → 브랜드에만 들어간 것 순, 같은 순위면 짧은 이름 먼저.
   * 음식과 가공식품이 한쪽에 밀려 사라지지 않도록 각 구분에서 앞쪽 항목을 함께 보여 준다.
   */
  search(q: string, limit = 40): Food[] {
    const tokens = q.split(/\s+/).map(searchKey).filter(Boolean);
    if (!tokens.length) return [];
    const full = tokens.join('');
    const where = tokens.map(() => 'instr(search, ?) > 0').join(' AND ');
    const rows = this.all(
      `SELECT *, CASE WHEN nkey = ? THEN 0 WHEN substr(nkey, 1, ?) = ? THEN 1 WHEN instr(nkey, ?) > 0 THEN 2 ELSE 3 END AS rk
       FROM foods WHERE ${where} ORDER BY rk, length(nkey), nkey LIMIT 400`,
      [full, full.length, full, tokens[0], ...tokens],
    );
    // 구분별로 앞쪽 몇 개를 먼저 확보하고 나머지는 순위대로 채운다.
    const perKind = Math.max(8, Math.floor(limit / 3));
    const picked = new Set<number>();
    const seenKind = new Map<string, number>();
    rows.forEach((r, i) => {
      const n = seenKind.get(r.kind_code) ?? 0;
      if (n < perKind) { picked.add(i); seenKind.set(r.kind_code, n + 1); }
    });
    for (let i = 0; i < rows.length && picked.size < limit; i++) picked.add(i);
    return [...picked].sort((a, b) => a - b).slice(0, limit).map((i) => this.map(rows[i]));
  }

  /** 한 구분(D·P …)의 항목을 통째로 새 목록으로 바꾼다. 트랜잭션 안에서 실행하며 실패하면 되돌린다. */
  replaceKind(kindCode: string, foods: Iterable<Food>, info: Omit<CatalogImportInfo, 'count'>) {
    const db = this.db;
    db.run('BEGIN');
    try {
      db.run('DELETE FROM foods WHERE kind_code=?', [kindCode]);
      const st = db.prepare(`INSERT OR REPLACE INTO foods(key,kind_code,kind,code,name,origin,maker,category,basis_label,basis_amount,basis_unit,serving_label,serving_amount,total_label,total_amount,kcal,carb,protein,fat,sugar,sodium,source_name,data_date,nkey,search)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      try {
        for (const f of foods) st.run(foodRow(kindCode, f));
      } finally { st.free(); }
      db.run(`INSERT OR REPLACE INTO imports(kind_code,kind,file_name,file_size,imported_at,rows,imported,skipped,reasons,base_date) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [kindCode, info.kind, info.fileName, info.fileSize, info.importedAt, info.rows, info.imported, info.skipped, JSON.stringify(info.reasons), info.baseDate]);
      db.run('COMMIT');
    } catch (e) {
      try { db.run('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  }
}

export function foodRow(kindCode: string, f: Food): (string | number | null)[] {
  const nkey = searchKey(f.name);
  return [f.key, kindCode, f.kind ?? '', f.code, f.name, f.origin ?? '', f.maker, f.category, f.basisLabel, f.basisAmount, f.basisUnit, f.servingLabel, f.servingAmount,
    f.totalLabel ?? '', f.totalAmount ?? null, f.kcal, f.carb, f.protein, f.fat, f.sugar, f.sodium, f.sourceName, f.dataDate, nkey, `${nkey}|${searchKey(f.maker)}`];
}
