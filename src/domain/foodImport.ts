import { Food, parseAmount } from './nutrition';

/**
 * 식약처 공식 식품영양성분 파일(공공데이터포털 '전국통합식품영양성분정보 표준데이터' 등)을 읽어
 * 로컬 검색 색인으로 바꾼다. CSV와 JSON을 받는다. 열 이름은 한글 원문 머리글로 찾는다.
 * 값이 비었거나 '-'이면 미확인(null)으로 둔다. 'Tr'(미량)은 측정된 아주 작은 값이라 0으로 둔다.
 */

const ALIASES: Record<string, string[]> = {
  code: ['식품코드', 'FOOD_CD', 'FOOD_CODE'],
  name: ['식품명', 'FOOD_NM_KR', 'FOOD_NM', 'DESC_KOR'],
  category: ['식품대분류명', '식품대분류', '대표식품명', '식품상세분류명', 'FOOD_CAT1_NM'],
  maker: ['업체명', '제조사명', '유통업체명', 'MAKER_NM', 'ANIMAL_PLANT'],
  basis: ['영양성분함량기준량', '영양성분기준량', '영양성분함량기준', 'NUTR_CONT_STD', 'SERVING_SIZE'],
  serving: ['1인(회)분량참고량', '1인(회)분량', '1회섭취참고량', '1회제공량', 'Z10500'],
  weight: ['식품중량', '총내용량', 'FOOD_WEIGHT'],
  kcal: ['에너지(kcal)', '에너지(㎉)', '열량(kcal)', '에너지', 'AMT_NUM1', 'NUTR_CONT1'],
  carb: ['탄수화물(g)', '탄수화물', 'AMT_NUM6', 'NUTR_CONT2'],
  protein: ['단백질(g)', '단백질', 'AMT_NUM3', 'NUTR_CONT3'],
  fat: ['지방(g)', '지방', 'AMT_NUM4', 'NUTR_CONT4'],
  sugar: ['당류(g)', '총당류(g)', '당류', 'AMT_NUM7', 'NUTR_CONT5'],
  sodium: ['나트륨(mg)', '나트륨', 'AMT_NUM13', 'NUTR_CONT6'],
  sourceName: ['출처명', '출처', 'SUB_REF_NAME'],
  dataDate: ['데이터생성일자', '데이터기준일자', '기준일자', 'CRT_YMD', 'RESEARCH_YMD'],
};

const normHeader = (h: string) => h.replace(/^﻿/, '').replace(/["'\s]/g, '').trim();

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some((x) => x !== '')) rows.push(row); }
  return rows;
}

export function num(v: unknown): number | null {
  if (v == null) return null;
  const s = String(v).trim().replace(/,/g, '');
  if (!s || s === '-' || /^(n\/?a|null|none|없음)$/i.test(s)) return null;
  if (/^tr$/i.test(s) || s === '미량') return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export interface ImportResult { foods: Food[]; total: number; skipped: number; columns: Record<string, string | null>; missingRequired: string[] }

function mapColumns(headers: string[]): Record<string, number | null> {
  const nh = headers.map(normHeader);
  const out: Record<string, number | null> = {};
  for (const [k, al] of Object.entries(ALIASES)) {
    let idx: number | null = null;
    for (const a of al) { const i = nh.indexOf(normHeader(a)); if (i >= 0) { idx = i; break; } }
    out[k] = idx;
  }
  return out;
}

function toFood(get: (k: string) => string | undefined, i: number): Food | null {
  const name = (get('name') ?? '').trim();
  if (!name) return null;
  const code = (get('code') ?? '').trim() || `row${i}`;
  const basisLabel = (get('basis') ?? '').trim();
  const basis = parseAmount(basisLabel) ?? (num(basisLabel) ? { amount: num(basisLabel)!, unit: 'g' as const } : null);
  const servingLabel = (get('serving') ?? '').trim() || (get('weight') ?? '').trim();
  const serving = parseAmount(servingLabel) ?? (num(servingLabel) ? { amount: num(servingLabel)!, unit: 'g' as const } : null);
  const sourceName = (get('sourceName') ?? '').trim();
  return {
    key: `mfds:${code}`,
    dataset: 'mfds',
    code,
    name,
    maker: (get('maker') ?? '').trim(),
    category: (get('category') ?? '').trim(),
    basisLabel,
    basisAmount: basis?.amount ?? null,
    basisUnit: basis?.unit ?? null,
    servingLabel,
    servingAmount: serving?.amount ?? null,
    kcal: num(get('kcal')), carb: num(get('carb')), protein: num(get('protein')), fat: num(get('fat')),
    sugar: num(get('sugar')), sodium: num(get('sodium')),
    sourceName: sourceName || '식품의약품안전처 식품영양성분 자료',
    dataDate: (get('dataDate') ?? '').trim(),
  };
}

const REQUIRED = ['name', 'basis', 'kcal'];
const LABEL: Record<string, string> = { name: '식품명', basis: '영양성분함량기준량', kcal: '에너지(kcal)' };

export function importFoodTable(headers: string[], rows: (string[] | Record<string, unknown>)[]): ImportResult {
  const cols = mapColumns(headers);
  const missingRequired = REQUIRED.filter((k) => cols[k] == null).map((k) => LABEL[k]);
  const columns: Record<string, string | null> = {};
  for (const k of Object.keys(cols)) columns[k] = cols[k] == null ? null : headers[cols[k]!];
  if (missingRequired.length) return { foods: [], total: rows.length, skipped: rows.length, columns, missingRequired };
  const foods: Food[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  rows.forEach((r, i) => {
    const get = (k: string) => {
      const c = cols[k];
      if (c == null) return undefined;
      const v = Array.isArray(r) ? r[c] : (r as Record<string, unknown>)[headers[c]];
      return v == null ? undefined : String(v);
    };
    const f = toFood(get, i);
    if (!f || seen.has(f.key)) { skipped++; return; }
    seen.add(f.key);
    foods.push(f);
  });
  return { foods, total: rows.length, skipped, columns, missingRequired };
}

/** 파일 내용(이미 문자열로 디코드됨)을 형식에 맞게 읽는다. */
export function importFoodFile(text: string, fileName: string): ImportResult {
  const trimmed = text.replace(/^﻿/, '').trimStart();
  if (/\.json$/i.test(fileName) || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const data = JSON.parse(trimmed);
    const recs: Record<string, unknown>[] = Array.isArray(data) ? data
      : Array.isArray(data.records) ? data.records
      : Array.isArray(data.data) ? data.data
      : Array.isArray(data?.body?.items) ? data.body.items
      : Array.isArray(data?.response?.body?.items) ? data.response.body.items
      : [];
    const headers = [...new Set(recs.flatMap((r) => Object.keys(r)))];
    return importFoodTable(headers, recs);
  }
  const rows = parseCsv(text);
  if (!rows.length) return { foods: [], total: 0, skipped: 0, columns: {}, missingRequired: ['식품명'] };
  return importFoodTable(rows[0], rows.slice(1));
}

/** 바이트 → 문자열: UTF-8이 아니면 EUC-KR(CP949)로 읽는다. */
export function decodeKorean(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'euc-kr' } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('euc-kr').decode(bytes), encoding: 'euc-kr' };
  }
}

/** 검색용 정규화: 공백·구두점 제거, 소문자 */
export function searchKey(s: string): string {
  return s.toLowerCase().replace(/[\s_\-·,()[\]/]/g, '');
}
