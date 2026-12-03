// K-FIND 엑셀 → 새 카탈로그 바이트. 기존 카탈로그를 복사한 새 DB에 쓰고, 끝까지 성공했을 때만 결과를 돌려준다.
// 호출한 쪽은 결과를 임시 파일에 쓴 뒤 이름을 바꿔 교체한다. 중간에 실패하면 기존 파일·메모리의 카탈로그는 그대로다.
import fs from 'node:fs';
import path from 'node:path';
import type { SqlJsStatic } from 'sql.js';
import { FoodCatalog, foodRow } from './catalog';
import { readXlsxRows, XlsxError } from './xlsx';
import { excelDate, kfindRowToFood, KfindHeader, mapKfindHeader } from '../domain/kfind';

export interface KindReport { kindCode: string; kind: string; rows: number; imported: number; skipped: number; reasons: Record<string, number>; before: number }
export interface ImportReport { fileName: string; totalRows: number; kinds: KindReport[]; skippedNoKind: number; seconds: number }

export async function importKfindFile(
  SQL: SqlJsStatic,
  current: Uint8Array | null,
  file: string,
  opts: { now?: () => number; onProgress?: (ratio: number, rows: number) => void } = {},
): Promise<{ bytes: Uint8Array; report: ImportReport }> {
  const now = opts.now ?? Date.now;
  const t0 = Date.now();
  const fileName = path.basename(file);
  const fileSize = fs.statSync(file).size;
  if (!/\.xlsx$/i.test(file)) throw new XlsxError('식약처에서 내려받은 엑셀(.xlsx) 파일을 골라 주세요.');
  const cat = FoodCatalog.open(SQL, current);
  const db = cat.db;
  try {
    const beforeCounts = new Map<string, number>();
    for (const r of db.exec('SELECT kind_code, COUNT(*) FROM foods GROUP BY kind_code')[0]?.values ?? []) beforeCounts.set(String(r[0]), Number(r[1]));
    let header: KfindHeader | null = null;
    let headerRow = 0;
    const kinds = new Map<string, KindReport & { baseDate: string; codes: Set<string> }>();
    let totalRows = 0;
    let skippedNoKind = 0;
    let headerError: string | null = null;
    db.run('BEGIN');
    const st = db.prepare(`INSERT OR REPLACE INTO foods(key,kind_code,kind,code,name,origin,maker,category,basis_label,basis_amount,basis_unit,serving_label,serving_amount,total_label,total_amount,kcal,carb,protein,fat,sugar,sodium,source_name,data_date,nkey,search)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    try {
      await readXlsxRows(file, (row, rn) => {
        if (!header) {
          // 머리글 행 찾기(보통 1행). 5행 안에 '식품코드'가 없으면 형식이 다른 파일이다.
          if (row.some((c) => (c ?? '').replace(/\s/g, '') === '식품코드')) {
            const h = mapKfindHeader(row);
            if (h.missing.length) { headerError = `필요한 열이 없어요: ${h.missing.join(', ')}`; return false; }
            header = h; headerRow = rn;
          } else if (rn >= 5) { headerError = '식약처 식품영양성분 DB 파일 형식이 아니에요(‘식품코드’ 열을 찾지 못했어요).'; return false; }
          return;
        }
        if (row.every((c) => !c)) return;
        totalRows++;
        const kindCode = (header.cols.kindCode != null ? (row[header.cols.kindCode] ?? '').trim() : '') || (row[header.cols.code!] ?? '').trim().charAt(0) || '?';
        let k = kinds.get(kindCode);
        if (!k) {
          db.run('DELETE FROM foods WHERE kind_code=?', [kindCode]);
          k = { kindCode, kind: '', rows: 0, imported: 0, skipped: 0, reasons: {}, before: beforeCounts.get(kindCode) ?? 0, baseDate: '', codes: new Set() };
          kinds.set(kindCode, k);
        }
        k.rows++;
        const { food, reason } = kfindRowToFood(row, header);
        let why: string | undefined = reason;
        if (food && k.codes.has(food.code)) why = '같은 식품코드가 파일 안에 또 있음';
        if (!food || why) { k.skipped++; k.reasons[why!] = (k.reasons[why!] ?? 0) + 1; return; }
        k.codes.add(food.code);
        if (!k.kind) k.kind = food.kind ?? '';
        if (!k.baseDate && header.cols.baseDate != null) k.baseDate = excelDate(row[header.cols.baseDate]);
        st.run(foodRow(kindCode, food));
        k.imported++;
      }, { onProgress: (p) => opts.onProgress?.(p, totalRows) });
      if (headerError) throw new XlsxError(headerError);
      if (!header) throw new XlsxError('빈 파일이에요.');
      const importedTotal = [...kinds.values()].reduce((a, k) => a + k.imported, 0);
      if (!importedTotal) throw new XlsxError('가져올 수 있는 식품이 한 건도 없어요.');
      for (const k of kinds.values()) {
        db.run(`INSERT OR REPLACE INTO imports(kind_code,kind,file_name,file_size,imported_at,rows,imported,skipped,reasons,base_date) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [k.kindCode, k.kind || k.kindCode, fileName, fileSize, now(), k.rows, k.imported, k.skipped, JSON.stringify(k.reasons), k.baseDate]);
      }
      st.free();
      db.run('COMMIT');
    } catch (e) {
      try { st.free(); } catch { /* 이미 해제됨 */ }
      try { db.run('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
    void headerRow;
    const bytes = db.export();
    return {
      bytes,
      report: {
        fileName, totalRows, skippedNoKind,
        kinds: [...kinds.values()].map(({ codes, baseDate, ...k }) => k), // eslint-disable-line @typescript-eslint/no-unused-vars
        seconds: Math.round((Date.now() - t0) / 100) / 10,
      },
    };
  } finally {
    cat.close();
  }
}
