import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Store, SCHEMA_VERSION } from '../src/storage/db';
import { DuruApi } from '../src/services/api';
import { kstToEpoch } from '../src/domain/dates';
import { getSQL } from './helpers';

// 0.1.0으로 만든 실제 DB 파일(tests/fixtures/duru-v1.sqlite)의 '사본'을 열어 v2로 올린다.
describe('0.1.0 → 0.2.0 데이터 이전', () => {
  it('일정·반복·기념일·알림·운동·식사·체중·컨디션·관심 게임·설정이 그대로 남는다', async () => {
    const SQL = await getSQL();
    const original = fs.readFileSync(path.join(__dirname, 'fixtures/duru-v1.sqlite'));
    const copy = new Uint8Array(original); // 사본
    expect(Store.inspect(SQL, copy)).toEqual({ ok: true, version: 1 });
    const store = Store.create(SQL, copy);
    expect(store.version).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(2);
    const api = new DuruApi(store, { now: () => kstToEpoch('2026-12-03', '08:00'), fetchText: async () => { throw new Error('offline'); } });

    const s = api['settings.get']();
    expect(s.onboarded).toBe(true);
    expect(s.profile).toMatchObject({ heightCm: 172, goal: 'fitness', availableDays: [1, 3, 5], avoidTags: ['jump'] });
    expect(s.nutrition.sex).toBeNull(); // 새 항목은 비어 있음
    expect(s.calorieTarget).toBeNull();
    expect(s.ai.enabled).toBe(false);

    const ev = store.listEvents();
    expect(ev.map((e) => e.title).sort()).toEqual(['월급날', '주간 회의', '주간 회의', '치과']);
    const cal = api['calendar.range']('2026-11-01', '2026-12-31').days;
    expect(cal['2026-11-24'].find((e) => e.title === '주간 회의')?.time).toBe('11:00'); // '이번 항목만' 수정 유지
    expect(cal['2026-12-01'].find((e) => e.title === '주간 회의')?.time).toBe('10:00');
    expect(cal['2026-11-30'].some((e) => e.title === '월급날')).toBe(true); // 31일 월간 반복 → 말일
    expect(ev.find((e) => e.title === '치과')?.remindOffsets).toEqual([60]);

    const an = api['anniv.list']()[0];
    expect(an).toMatchObject({ title: '결혼기념일', month: 2, day: 29, offsetsDays: [7, 0] });
    expect(api['todos.list']().map((t) => t.title)).toContain('보고서 제출');

    const body = api['body.range']('2026-11-01', '2026-12-03');
    expect(body.weights.map((w: any) => w.kg)).toEqual([70.2, 69.8]);
    expect(body.checkins[0]).toMatchObject({ sleepHours: 6.5, fatigue: 2 });

    const r = api['routines.list']();
    expect(r[0]).toMatchObject({ name: '맨몸 기초', days: [1, 3, 5] });
    expect(store.listWorkoutDays('2026-12-01', '2026-12-01')[0].status).toBe('short');

    // 이전 식사 기록의 영양값은 '미확인'(null)으로 유지 — 0으로 채우지 않음
    const meals = store.listMeals('2026-11-01', '2026-12-03');
    expect(meals).toHaveLength(2);
    expect(meals.every((m) => m.nutrition === null)).toBe(true);
    const day = api['diet.day']('2026-11-30');
    expect(day.unknownItems).toBe(1);
    expect(day.sum.unknown.kcal).toBe(1);
    expect(api['favorites.list']()[0].name).toBe('닭가슴살 샐러드');

    const gl = api['games.list']();
    expect(gl.map((g) => g.name)).toHaveLength(7);
    expect(gl.find((g) => g.id === 'hsr')!.sources.map((x) => x.id)).toEqual(expect.arrayContaining(['hsr-site', 'hsr-json'])); // 공식 목록 출처 추가
    expect(gl.find((g) => g.id === 'azur-promilia')!.officialUrl).toBe('https://azurpromilia.nexon.com/news/notice');
    // 0.3.0: 링크 모드였던 4개 게임은 '공식 공지 화면 읽기'로 바뀐다
    const src = (gid: string) => gl.find((g) => g.id === gid)!.sources;
    for (const gid of ['nikke', 'trickcal', 'azur-promilia', 'mongil-stardive']) expect(src(gid).map((x) => x.type)).toEqual(['rendered']);
    expect(src('nikke')[0].url).toBe('https://game.naver.com/lounge/nikke/home');
    expect(gl.find((g) => g.id === 'nikke')!.officialUrl).toBe('https://game.naver.com/lounge/nikke/home');
    // 원본 파일은 건드리지 않았다
    expect(Store.inspect(SQL, new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures/duru-v1.sqlite')))).version).toBe(1);
  });
});
