// 식약처 식품영양성분 DB(K-FIND) 엑셀 내려받기 파일의 행을 Duru 식품으로 바꾼다.
// 음식 DB(데이터구분 D)와 가공식품 DB(P)는 앞쪽 열은 같고, 1회량·업체 열이 다르다. 머리글 이름으로 열을 찾는다.
//   음식:     1인(회)분량 참고량(대부분 빈칸), 식품중량, 업체명, 식품기원명(가정식·외식·급식…)
//   가공식품: 1회 섭취참고량, 식품중량(총내용량), 제조사명·수입업체명·유통업체명
// 값이 빈칸이면 '정보 없음'(null)으로 둔다. 0으로 채우지 않는다.
import { Food } from './nutrition';
import { num } from './foodImport';

export const KFIND_COLUMNS = {
  code: ['식품코드'],
  name: ['식품명'],
  kindCode: ['데이터구분코드'],
  kind: ['데이터구분명'],
  origin: ['식품기원명'],
  category: ['대표식품명', '식품대분류명'],
  basis: ['영양성분함량기준량'],
  kcal: ['에너지(kcal)'],
  carb: ['탄수화물(g)'],
  protein: ['단백질(g)'],
  fat: ['지방(g)'],
  sugar: ['당류(g)'],
  sodium: ['나트륨(mg)'],
  serving: ['1회 섭취참고량', '1인(회)분량 참고량', '1인(회)분량참고량'],
  weight: ['식품중량'],
  maker: ['제조사명', '업체명'],
  importer: ['수입업체명'],
  distributor: ['유통업체명'],
  sourceName: ['출처명'],
  created: ['데이터생성일자'],
  baseDate: ['데이터기준일자'],
} as const;
export type KfindCol = keyof typeof KFIND_COLUMNS;

const REQUIRED: KfindCol[] = ['code', 'name', 'basis', 'kcal'];

const normH = (h: string) => h.replace(/^﻿/, '').replace(/\s/g, '');

export interface KfindHeader { cols: Record<KfindCol, number | null>; missing: string[] }

export function mapKfindHeader(headers: string[]): KfindHeader {
  const nh = headers.map((h) => normH(h ?? ''));
  const cols = {} as Record<KfindCol, number | null>;
  for (const [k, names] of Object.entries(KFIND_COLUMNS) as [KfindCol, readonly string[]][]) {
    let idx: number | null = null;
    for (const n of names) { const i = nh.indexOf(normH(n)); if (i >= 0) { idx = i; break; } }
    cols[k] = idx;
  }
  const missing = REQUIRED.filter((k) => cols[k] == null).map((k) => KFIND_COLUMNS[k][0]);
  return { cols, missing };
}

/** 엑셀 날짜 일련번호(46350) 또는 '2026-11-24' → 'YYYY-MM-DD' */
export function excelDate(v: string | undefined): string {
  const s = (v ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return s;
}

const unitOf = (u: string): 'g' | 'ml' => (/^m?l$/i.test(u) || /ml/i.test(u) ? 'ml' : 'g');

/**
 * '100g', '250ml', '200ml(g)', '30g(ml)' → 기준량과 같은 단위의 양. 아래는 환산하지 않는다(null):
 *  - 숫자가 여럿인 범주별 참고량('드레싱 15g, 덮밥소스 30g')
 *  - 무게·부피가 없는 것('1식', '1개')
 *  - 기준량과 단위가 다른 것(100g 기준인데 200ml) — 밀도를 모르므로
 */
export function parseSameUnit(label: string | undefined, basisUnit: 'g' | 'ml' | null): number | null {
  const s = (label ?? '').replace(/(\d),(\d{3})/g, '$1$2').trim();
  if (!s || !basisUnit) return null;
  const ms = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(g|ml|mL|ML|L|kg)(?:\s*\(\s*(g|ml|mL|ML)\s*\))?/g)];
  if (ms.length !== 1) return null;
  const [, n, u0, alt] = ms[0];
  let amount = Number(n);
  if (!(amount > 0)) return null;
  let u: 'g' | 'ml';
  if (u0 === 'kg') { amount *= 1000; u = 'g'; } else if (u0 === 'L') { amount *= 1000; u = 'ml'; } else u = unitOf(u0);
  if (u === basisUnit) return amount;
  if (alt && unitOf(alt) === basisUnit) return amount; // '200ml(g)': 자료가 두 단위를 같은 양으로 적은 경우
  return null;
}

export function parseBasis(label: string | undefined): { amount: number; unit: 'g' | 'ml' } | null {
  const s = (label ?? '').trim();
  const m = /^(\d+(?:\.\d+)?)\s*(g|ml|mL|ML)$/.exec(s);
  if (!m) return null;
  const amount = Number(m[1]);
  return amount > 0 ? { amount, unit: unitOf(m[2]) } : null;
}

const clean = (v: string | undefined) => (v ?? '').replace(/﻿/g, '').replace(/\s+/g, ' ').trim();
const present = (v: string | undefined) => { const c = clean(v); return c && c !== '해당없음' ? c : ''; };
const r4 = (n: number | null) => (n == null ? null : Math.round(n * 10000) / 10000);

export type SkipReason = '식품명 없음' | '식품코드 없음' | '같은 식품코드가 파일 안에 또 있음';

export function kfindRowToFood(row: string[], h: KfindHeader): { food: Food | null; reason?: SkipReason } {
  const g = (k: KfindCol) => { const i = h.cols[k]; return i == null ? undefined : row[i]; };
  const code = clean(g('code'));
  const name = clean(g('name'));
  if (!name) return { food: null, reason: '식품명 없음' };
  if (!code) return { food: null, reason: '식품코드 없음' };
  const basisLabel = clean(g('basis'));
  const basis = parseBasis(basisLabel);
  const unit = basis?.unit ?? null;
  const servingLabel = clean(g('serving'));
  const totalLabel = clean(g('weight'));
  const kind = clean(g('kind')) || ({ D: '음식', P: '가공식품', R: '원재료성 식품' } as Record<string, string>)[clean(g('kindCode'))] || '공식 자료';
  const origin = present(g('origin'));
  const maker = present(g('maker')) || present(g('importer')) || present(g('distributor'));
  const food: Food = {
    key: `kfind:${code}`,
    dataset: 'kfind',
    code,
    name,
    maker,
    category: present(g('category')),
    basisLabel,
    basisAmount: basis?.amount ?? null,
    basisUnit: unit,
    servingLabel,
    servingAmount: parseSameUnit(servingLabel, unit),
    kcal: r4(num(g('kcal'))), carb: r4(num(g('carb'))), protein: r4(num(g('protein'))), fat: r4(num(g('fat'))),
    sugar: r4(num(g('sugar'))), sodium: r4(num(g('sodium'))),
    sourceName: `${present(g('sourceName')) || '식품의약품안전처'} 식품영양성분DB(${kind})`,
    dataDate: excelDate(g('created')),
    kind,
    origin: kind === '가공식품' && origin === '가공식품' ? '' : origin,
    totalLabel,
    totalAmount: parseSameUnit(totalLabel, unit),
  };
  return { food };
}
