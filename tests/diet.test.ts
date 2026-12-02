import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { decodeKorean, importFoodFile, parseCsv } from '../src/domain/foodImport';
import { estimateEnergy, EMPTY_NUTRITION_PROFILE, macroObservation, makeSnapshot, scaleNutrients, sumSnapshots, dailyNutrition } from '../src/domain/nutrition';
import { makeApi } from './helpers';

// 픽스처는 공식 표준데이터의 열 이름만 따른 '테스트 값'이다(실제 영양값 아님).
const csv = fs.readFileSync(path.join(__dirname, 'fixtures/foods-standard.csv'), 'utf8');

describe('식품 파일 가져오기', () => {
  it('공식 한글 머리글을 찾아 기준량·1회 참고량·영양값을 읽는다', () => {
    const r = importFoodFile(csv, 'foods.csv');
    expect(r.missingRequired).toEqual([]);
    expect(r.foods).toHaveLength(3);
    expect(r.skipped).toBe(1); // 이름 없는 행
    const kimchi = r.foods[0];
    expect(kimchi).toMatchObject({ key: 'mfds:TEST-001', name: '테스트 김치찌개', basisAmount: 100, basisUnit: 'g', servingAmount: 250, kcal: 50, carb: 4, protein: 4, fat: 2.5 });
    const rice = r.foods[1];
    expect(rice.sugar).toBeNull(); // '-'는 미확인
    const soy = r.foods[2];
    expect(soy).toMatchObject({ basisUnit: 'ml', servingAmount: 190, sugar: 0, maker: '테스트식품(주)' }); // 식품중량 사용, Tr=0
  });
  it('필수 열이 없으면 거절하고 이유를 알려준다', () => {
    const r = importFoodFile('이름,칼로리\n밥,300\n', 'x.csv');
    expect(r.missingRequired).toContain('식품명');
    expect(r.foods).toEqual([]);
  });
  it('EUC-KR 파일과 따옴표·쉼표가 든 칸을 읽는다', () => {
    const bytes = new Uint8Array([0xc0, 0xbd, 0xbd, 0xc4]); // '음식' (EUC-KR)
    expect(decodeKorean(bytes)).toEqual({ text: '음식', encoding: 'euc-kr' });
    expect(parseCsv('a,"b,c","d""e"\r\n1,2,3')).toEqual([['a', 'b,c', 'd"e'], ['1', '2', '3']]);
  });
  it('JSON(records 배열)도 읽는다', () => {
    const r = importFoodFile(JSON.stringify({ records: [{ 식품코드: 'J1', 식품명: '테스트 우유', 영양성분함량기준량: '100ml', ' 에너지(kcal)': '65', '단백질(g)': '3.2' }] }), 'f.json');
    expect(r.foods[0]).toMatchObject({ name: '테스트 우유', kcal: 65, protein: 3.2, carb: null, fat: null });
  });
});

describe('양 환산과 합계', () => {
  const food = importFoodFile(csv, 'foods.csv').foods[0];
  it('100g 기준값을 먹은 양으로 환산하고, 1회 참고량 배수도 g으로 바꾼다', () => {
    expect(scaleNutrients(food, 250)).toEqual({ kcal: 125, carb: 10, protein: 10, fat: 6.3 });
    const s = makeSnapshot(food, 'serving', 1.5);
    expect(s).toMatchObject({ amount: 375, servings: 1.5, basisLabel: '100g당', kcal: 188 });
  });
  it('미확인 값은 0으로 더하지 않고 따로 센다', () => {
    const a = makeSnapshot(food, 'g', 100);
    const b = { ...a, kcal: null, fat: null };
    const r = sumSnapshots([a, b, null]);
    expect(r.totals.kcal).toBe(50);
    expect(r.unknown.kcal).toBe(2);
    expect(r.noData).toBe(1);
  });
});

describe('에너지 추정', () => {
  const p = { ...EMPTY_NUTRITION_PROFILE, sex: 'male' as const, birthYear: 1996, heightCm: 175, activity: 'light' as const };
  it('Mifflin-St Jeor 기초대사량과 활동 계수로 유지 필요량을 낸다', () => {
    const e = estimateEnergy(p, 70, '2026-12-03');
    // 10*70 + 6.25*175 - 5*30 + 5 = 1648.75
    expect(e.bmr).toBe(1649);
    expect(e.maintenance).toBe(Math.round(1649 * 1.375));
    expect(e.target?.direction).toBe('keep');
  });
  it('감량 목표는 속도만큼 줄인 범위를 내고, 기초대사량 아래로는 보류한다', () => {
    const e = estimateEnergy({ ...p, goalWeightKg: 65, pace: 'normal' }, 70, '2026-12-03');
    expect(e.target).toMatchObject({ direction: 'lose', dailyDelta: -550 });
    expect(e.target!.max - e.target!.min).toBe(200);
    const low = estimateEnergy({ ...p, activity: 'sedentary', goalWeightKg: 48, pace: 'normal', sex: 'female', heightCm: 150 }, 52, '2026-12-03');
    expect(low.target).toBeNull();
    expect(low.hold).toMatch(/기초대사량/);
  });
  it('빠진 값·범위 밖은 자동 목표를 만들지 않는다', () => {
    expect(estimateEnergy(EMPTY_NUTRITION_PROFILE, null, '2026-12-03').missing).toEqual(['성별', '출생 연도', '키', '현재 체중', '평소 활동량']);
    expect(estimateEnergy({ ...p, birthYear: 2010 }, 60, '2026-12-03').hold).toMatch(/성인/);
    expect(estimateEnergy({ ...p, pregnantOrLactating: true }, 60, '2026-12-03').hold).toMatch(/임신/);
    expect(estimateEnergy({ ...p, goalWeightKg: 50 }, 60, '2026-12-03').hold).toMatch(/저체중/);
  });
});

describe('7일 관찰', () => {
  it('영양값이 모두 확인된 날이 3일 미만이면 관찰하지 않는다', () => {
    const snap = (kcal: number, carb: number, protein: number, fat: number) => ({ source: 'manual' as const, foodKey: null, foodName: 'x', sourceName: '', basisLabel: '', amount: 100, unit: 'g' as const, servings: null, servingLabel: '', kcal, carb, protein, fat });
    const meals = [
      { date: '2026-12-01', skipped: false, nutrition: snap(600, 100, 15, 15) },
      { date: '2026-12-02', skipped: false, nutrition: snap(600, 100, 15, 15) },
      { date: '2026-12-03', skipped: false, nutrition: null }, // 미확인 → 그날은 불완전
    ];
    const days = dailyNutrition(meals, '2026-11-27', '2026-12-03');
    expect(days.filter((d) => d.complete)).toHaveLength(2);
    expect(macroObservation(days).ready).toBe(false);
    meals.push({ date: '2026-11-30', skipped: false, nutrition: snap(600, 100, 15, 15) });
    const o = macroObservation(dailyNutrition(meals, '2026-11-27', '2026-12-03'));
    expect(o.ready).toBe(true);
    expect(o.pct).toEqual({ carb: 67, protein: 10, fat: 23 });
    expect(o.suggestion).toMatch(/탄수화물/);
    expect(o.source).toMatch(/2020 한국인 영양소 섭취기준/);
  });
});

describe('식단 API', () => {
  it('가져오기 → 검색 → 스냅샷 기록 → 하루 합계·목표 상태', async () => {
    const { api } = await makeApi();
    expect(api['foods.import'](csv, 'foods.csv').count).toBe(3);
    const found = api['foods.search']('김치');
    expect(found[0].name).toBe('테스트 김치찌개');
    const snap = makeSnapshot(found[0], 'g', 300);
    api['meals.save']({ date: '2026-12-03', slot: 'lunch', name: found[0].name, portion: '300g', tags: [], skipped: false, nutrition: snap });
    api['meals.save']({ date: '2026-12-03', slot: 'dinner', name: '라벨 없는 간식', portion: '', tags: [], skipped: false });
    api['diet.setTarget']({ kind: 'user', min: 1800, max: 2200 });
    const d = api['diet.day']('2026-12-03');
    expect(d.sum.totals.kcal).toBe(150);
    expect(d.unknownItems).toBe(1);
    expect(d.status).toBe('below');
    expect(api['foods.lists']().recent[0].key).toBe('mfds:TEST-001');
    // 다시 가져와도 기록 스냅샷은 그대로
    api['foods.import'](csv.replace('100g,50,', '100g,999,'), 'foods.csv');
    expect(api['diet.day']('2026-12-03').sum.totals.kcal).toBe(150);
  });
  it('자동 목표는 확정 후 체중이 바뀌어도 그대로이고, 새 추정이 있다는 표시만 한다', async () => {
    const { api } = await makeApi();
    api['diet.setProfile']({ sex: 'female', birthYear: 1990, heightCm: 163, activity: 'moderate', goalWeightKg: 55, pace: 'slow' });
    api['body.setWeight']('2026-12-01', 63);
    const t = api['diet.setTarget']({ kind: 'auto' })!;
    api['body.setWeight']('2026-12-03', 59);
    const e = api['diet.energy']();
    expect(e.target).toEqual(t);
    expect(e.stale).toBe(true);
  });
  it('직접 입력 식품: 비운 값은 미확인으로 남는다', async () => {
    const { api } = await makeApi();
    const f = api['foods.saveManual']({ name: '편의점 샌드위치', basisAmount: 180, basisUnit: 'g', servingAmount: 180, kcal: 420, carb: null, protein: 18, fat: null, note: '제품 라벨' });
    expect(makeSnapshot(f, 'serving', 1)).toMatchObject({ kcal: 420, carb: null, protein: 18, fat: null, amount: 180 });
  });
});
