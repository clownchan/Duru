import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importKfindFile } from '../src/catalog/importer';
import { FoodCatalog } from '../src/catalog/catalog';
import { excelDate, parseSameUnit } from '../src/domain/kfind';
import { amountFromInput, makeSnapshot, scaleNutrients } from '../src/domain/nutrition';
import { DuruApi } from '../src/services/api';
import { kstToEpoch } from '../src/domain/dates';
import { getSQL, makeApi } from './helpers';

// 픽스처: 식약처 K-FIND 음식 DB·가공식품 DB 실제 파일에서 고른 행(머리글 그대로) + 검사용 행
//  kfind-food.xlsx: 12행 + 같은 식품코드 1행 + 식품명 빈 1행
//  kfind-processed.xlsx: 13행 + 탄수화물·단백질·지방이 빈 1행
const FOOD = path.join(__dirname, 'fixtures/kfind-food.xlsx');
const PROC = path.join(__dirname, 'fixtures/kfind-processed.xlsx');

async function both() {
  const SQL = await getSQL();
  const a = await importKfindFile(SQL, null, FOOD);
  const b = await importKfindFile(SQL, a.bytes, PROC);
  return { SQL, a, b, cat: FoodCatalog.open(SQL, b.bytes) };
}

describe('K-FIND 엑셀 가져오기', () => {
  it('파일별 열을 매핑하고 가져온 수·건너뛴 이유를 센다', async () => {
    const { a, b, cat } = await both();
    expect(a.report.kinds).toEqual([{ kindCode: 'D', kind: '음식', rows: 14, imported: 12, skipped: 2, reasons: { '같은 식품코드가 파일 안에 또 있음': 1, '식품명 없음': 1 }, before: 0 }]);
    expect(b.report.kinds[0]).toMatchObject({ kindCode: 'P', kind: '가공식품', rows: 14, imported: 14, skipped: 0 });
    expect(cat.count('D')).toBe(12);
    expect(cat.count('P')).toBe(14);
    const info = cat.imports();
    expect(info.map((i) => [i.kind, i.count, i.baseDate])).toEqual([['음식', 12, '2026-11-24'], ['가공식품', 14, '2026-11-24']]);
  });

  it('음식: 100mL·100g 기준, 식품중량, 식품기원명(동명 구분)을 담는다', async () => {
    const { cat } = await both();
    const k = cat.get('kfind:D306-266000000-0001')!;
    expect(k).toMatchObject({ name: '김치찌개', kind: '음식', origin: '외식(분석함량)', basisAmount: 100, basisUnit: 'g', kcal: 61, carb: 2.98, protein: 3.77, fat: 3.75, totalAmount: 400, servingAmount: null, maker: '' });
    const school = cat.get('kfind:D506-266000000-0001')!;
    expect(school).toMatchObject({ basisUnit: 'ml', totalAmount: 200, origin: '초등학교급식(재료량 기반 산출 함량)' });
  });

  it('가공식품: 제조사(브랜드), 1회 섭취참고량, 총내용량. 범주별 참고량은 환산하지 않는다', async () => {
    const { cat } = await both();
    const ramen = cat.get('kfind:P108-003000400-0413')!;
    expect(ramen).toMatchObject({ name: '해물컵라면', kind: '가공식품', maker: '주식회사 면장', basisAmount: 100, kcal: 467, servingAmount: null, totalAmount: 105 });
    expect(ramen.servingLabel).toContain('유탕면(용기)80g');
    const milk = cat.get('kfind:P119-204020400-0808')!;
    expect(milk).toMatchObject({ basisUnit: 'ml', servingAmount: 200, totalAmount: 225 });
    const stew = cat.get('kfind:P123-208020300-0924')!;
    expect(stew).toMatchObject({ basisUnit: 'g', servingAmount: 200, totalAmount: 500 }); // '200ml(g)'
    const empty = cat.get('kfind:P999-TEST-0001')!;
    expect(empty).toMatchObject({ carb: null, protein: null, fat: null });
  });

  it('같은 파일을 다시 가져와도 중복되지 않는다(그 구분만 통째로 교체)', async () => {
    const { SQL, b } = await both();
    const again = await importKfindFile(SQL, b.bytes, PROC);
    expect(again.report.kinds[0]).toMatchObject({ before: 14, imported: 14 });
    const cat = FoodCatalog.open(SQL, again.bytes);
    expect(cat.count()).toBe(26);
    expect(cat.count('D')).toBe(12); // 다른 구분은 그대로
  });

  it('형식이 다르거나 손상된 파일은 거절하고, 기존 카탈로그는 그대로다', async () => {
    const { SQL, b } = await both();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfind-'));
    const broken = path.join(dir, 'broken.xlsx');
    fs.writeFileSync(broken, fs.readFileSync(PROC).subarray(0, 3000));
    await expect(importKfindFile(SQL, b.bytes, broken)).rejects.toThrow();
    const csv = path.join(dir, 'x.csv');
    fs.writeFileSync(csv, 'a,b');
    await expect(importKfindFile(SQL, b.bytes, csv)).rejects.toThrow(/xlsx/);
    const other = path.join(dir, 'other.xlsx');
    fs.copyFileSync(path.join(__dirname, 'fixtures/kfind-food.xlsx'), other);
    // 원본 카탈로그 바이트로 연 결과가 변하지 않았는지
    const cat = FoodCatalog.open(SQL, b.bytes);
    expect(cat.count()).toBe(26);
  });

  it('검색: 이름 정확 일치 → 앞부분 일치 순, 음식·가공식품 모두, 브랜드 낱말로도 찾는다', async () => {
    const { cat } = await both();
    const r = cat.search('김치찌개');
    expect(r.length).toBe(6);
    expect(new Set(r.map((f) => f.kind))).toEqual(new Set(['음식', '가공식품']));
    expect(r.every((f) => f.name === '김치찌개')).toBe(true);
    const cup = cat.search('컵라면');
    expect(cup.map((f) => f.name)).toEqual(expect.arrayContaining(['해물컵라면', '포포차차 컵라면', '홍쇼뉴유면 컵라면', '하카타 돈코츠 컵라면']));
    expect(cat.search('농심 신라면').map((f) => f.maker)).toEqual(['(주)농심', '(주)농심', '(주)농심']);
    expect(cat.search('없는음식이름')).toEqual([]);
  });
});

describe('단위·분량', () => {
  it('같은 단위로 확인된 양만 환산한다', () => {
    expect(parseSameUnit('210g', 'g')).toBe(210);
    expect(parseSameUnit('200ml(g)', 'g')).toBe(200);
    expect(parseSameUnit('250ml', 'g')).toBeNull(); // 밀도를 모름
    expect(parseSameUnit('드레싱 15g, 덮밥소스 30g', 'g')).toBeNull();
    expect(parseSameUnit('1식', 'g')).toBeNull();
    expect(parseSameUnit('1.5L', 'ml')).toBe(1500);
    expect(excelDate('46350')).toBe('2026-11-24');
  });
  it('100g당 150kcal 음식을 200g 먹으면 300kcal', () => {
    const f = { basisAmount: 100, kcal: 150, carb: 20, protein: 5, fat: null };
    expect(scaleNutrients(f, 200)).toEqual({ kcal: 300, carb: 40, protein: 10, fat: null });
  });
  it('총내용량·1회 섭취참고량 배수 → 실제 양. 중량을 모르면 null', () => {
    expect(amountFromInput({ servingAmount: null, totalAmount: 105 }, 'total', 1)).toBe(105);
    expect(amountFromInput({ servingAmount: 200, totalAmount: 225 }, 'serving', 1.5)).toBe(300);
    expect(amountFromInput({ servingAmount: null, totalAmount: null }, 'serving', 1)).toBeNull();
  });
});

describe('앱 연결: 검색·기록·DB 갱신 후에도 과거 기록 유지', () => {
  async function setup() {
    const { SQL, b } = await both();
    let cat: FoodCatalog | null = FoodCatalog.open(SQL, b.bytes);
    const { api, store } = await makeApi();
    const a2 = new DuruApi(store, { now: () => kstToEpoch('2026-12-03', '12:00'), fetchText: async () => { throw new Error('offline'); }, catalog: () => cat });
    return { SQL, api: a2, store, setCat: (c: FoodCatalog | null) => { cat = c; }, bytes: b.bytes, base: api };
  }

  it('직접 입력 + 공식 DB를 함께 검색하고, 같은 값 중복은 묶는다', async () => {
    const { api } = await setup();
    api['foods.saveManual']({ name: '우리집 김치찌개', basisAmount: 100, basisUnit: 'g', kcal: 80, carb: 3, protein: 5, fat: 4 });
    const r = api['foods.search']('김치찌개');
    expect(r[0]).toMatchObject({ name: '우리집 김치찌개', dataset: 'manual' });
    const school = r.filter((f) => f.kind === '음식' && f.basisUnit === 'ml');
    expect(school).toHaveLength(4); // 급식·외식(산출) 4종은 기원명이 달라 따로 보인다
    const shin = api['foods.search']('신라면');
    expect(shin).toHaveLength(1);
    expect(shin[0].sameCount).toBe(3);
    expect(api['foods.status']().officialCount).toBe(26);
  });

  it('선택 → 분량 변경 → 저장 → DB 갱신·삭제 후에도 기록과 합계 유지', async () => {
    const { SQL, api, setCat, bytes } = await setup();
    const stew = api['foods.get']('kfind:D306-266000000-0001')!;
    const ramen = api['foods.get']('kfind:P108-003000400-0413')!;
    // 음식 김치찌개 1인분(400g) → 250g으로 변경
    const s1 = makeSnapshot(stew, 'g', 250);
    expect(s1).toMatchObject({ amount: 250, kcal: 153, carb: 7.5, protein: 9.4, fat: 9.4, kind: '음식', source: 'kfind', origin: '외식(분석함량)' });
    // 컵라면 총내용량 1개(105g)
    const s2 = makeSnapshot(ramen, 'total', 1);
    expect(s2).toMatchObject({ amount: 105, kcal: 490, totals: 1, maker: '주식회사 면장' });
    api['meals.save']({ date: '2026-12-03', slot: 'lunch', name: stew.name, portion: '250g', tags: [], skipped: false, nutrition: s1 });
    api['meals.save']({ date: '2026-12-03', slot: 'dinner', name: ramen.name, portion: '1개', tags: [], skipped: false, nutrition: s2 });
    const before = api['diet.day']('2026-12-03');
    expect(before.sum.totals.kcal).toBe(643);
    api['foods.setFavorite'](ramen.key, true);
    expect(api['foods.lists']().favorites[0].key).toBe(ramen.key);
    expect(api['foods.lists']().recent.map((f) => f.key)).toEqual(expect.arrayContaining([stew.key, ramen.key]));

    // 공식 DB를 새 값으로 다시 가져온 것처럼: 카탈로그의 값을 바꾼다
    const changed = FoodCatalog.open(SQL, bytes);
    changed.db.run(`UPDATE foods SET kcal = kcal * 2`);
    setCat(changed);
    expect(api['foods.get'](stew.key)!.kcal).toBe(122);
    const after = api['diet.day']('2026-12-03');
    expect(after.sum.totals).toEqual(before.sum.totals);
    expect(after.meals.find((m) => m.slot === 'lunch')!.nutrition).toMatchObject({ kcal: 153, basis: { kcal: 61 } });
    // 카탈로그가 아예 없어도(손상·삭제) 기록은 그대로, 검색은 직접 입력만
    setCat(null);
    expect(api['diet.day']('2026-12-03').sum.totals.kcal).toBe(643);
    expect(api['foods.lists']().favorites).toEqual([]);
  });

  it('영양값이 빈 항목은 정보 없음(null)으로 계산하고 합계에서 따로 센다', async () => {
    const { api } = await setup();
    const f = api['foods.get']('kfind:P999-TEST-0001')!;
    const s = makeSnapshot(f, 'g', 50);
    expect(s).toMatchObject({ carb: null, protein: null, fat: null });
    expect(s.kcal).not.toBeNull();
    api['meals.save']({ date: '2026-12-03', slot: 'snack', name: f.name, portion: '50g', tags: [], skipped: false, nutrition: s });
    const d = api['diet.day']('2026-12-03');
    expect(d.sum.unknown).toMatchObject({ carb: 1, protein: 1, fat: 1, kcal: 0 });
  });
});
