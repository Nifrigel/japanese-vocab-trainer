import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { DEFAULT_SETTINGS, type Word } from './types';
import type { AppData } from './store';
import { applyWeight, nextWeight, pickTest, rebuildWeightsFromLog, weightStatus } from './weights';
import { exportJson, parseImport } from './store';

const s = DEFAULT_SETTINGS;
const at = new Date('2026-12-20T00:00:00Z');

function words(n: number): Word[] {
  return Array.from({ length: n }, (_, i) => ({ id: `w${i}`, forms: [`語${i}`], readings: ['ご'], meaningEn: '', meaningRu: '', level: 'N5', hasKanji: true }));
}
function data(): AppData {
  return { settings: structuredClone(DEFAULT_SETTINGS), progress: {}, customWords: [], log: [] };
}

describe('веса', () => {
  it('верно ×0.4, ошибка ×4, трудно и легко мягче и сильнее', () => {
    expect(nextWeight(undefined, 3, s, at).w).toBe(0.4);
    expect(nextWeight(undefined, 1, s, at).w).toBe(4);
    expect(nextWeight(undefined, 2, s, at).w).toBeCloseTo(Math.sqrt(0.4), 3);
    expect(nextWeight(undefined, 4, s, at).w).toBeCloseTo(0.16, 3);
  });
  it('ошибка, затем верный ответ — всё ещё «с ошибками»; два верных — нет', () => {
    let ws = nextWeight(undefined, 1, s, at);
    ws = nextWeight(ws, 3, s, at);
    expect(ws.w).toBeCloseTo(1.6, 3);
    expect(weightStatus(ws)).toBe('trouble');
    ws = nextWeight(ws, 3, s, at);
    expect(weightStatus(ws)).toBe('learning');
    expect(ws).toMatchObject({ seen: 3, wrong: 1 });
  });
  it('слово с ошибкой попадает в тест намного чаще нового', () => {
    const d = data();
    const pool = words(300);
    applyWeight(d, 'w0', 'reading', 1, at); // одна ошибка → вес 4
    let hitsTrouble = 0, hitsNew = 0;
    for (let i = 0; i < 2000; i++) {
      const t = pickTest(d, pool);
      expect(new Set(t.map((w) => w.id)).size).toBe(20);
      if (t.some((w) => w.id === 'w0')) hitsTrouble++;
      if (t.some((w) => w.id === 'w1')) hitsNew++;
    }
    expect(hitsTrouble / hitsNew).toBeGreaterThan(3);
  });
});

describe('перенос прогресса', () => {
  it('веса пересчитываются по журналу при импорте старого экспорта', () => {
    const d = data();
    d.log = [
      { wordId: 'a', skill: 'reading', rating: 3, correct: true, answer: 'x', mode: 'typed', at: at.toISOString() },
      { wordId: 'b', skill: 'reading', rating: 1, correct: false, answer: 'x', mode: 'typed', at: at.toISOString() },
    ];
    d.progress = { a: { wordId: 'a', cards: {} }, b: { wordId: 'b', cards: {} } };
    const old = JSON.parse(exportJson(d));
    old.settings = { newPerDay: 10, retention: 0.9, lists: { N5: true, N4: false, mine: true }, newOrder: 'list' };
    const back = parseImport(JSON.stringify(old));
    expect(back.settings.algorithm).toBe('weights');
    expect(back.progress.a.weights!.reading!.w).toBe(0.4);
    expect(back.progress.b.weights!.reading!.w).toBe(4);
    rebuildWeightsFromLog(back);
    expect(back.progress.b.weights!.reading!.seen).toBe(1);
  });
});

describe('выборка теста', () => {
  it('берёт слова из всей выборки, а не из маленького подмножества', () => {
    const d = data();
    const pool = words(563);
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) for (const w of pickTest(d, pool)) seen.add(w.id);
    // 100 тестов по 20 вопросов при равных весах покрывают почти все 563 слова
    expect(seen.size).toBeGreaterThan(540);
  });
  it('по умолчанию ошибка не повторяется в том же тесте, потолок веса 64 = 4³', () => {
    expect(DEFAULT_SETTINGS.retryInTest).toBe(false);
    let ws = nextWeight(undefined, 1, s, at);
    ws = nextWeight(ws, 1, s, at);
    expect(ws.w).toBe(16);
    ws = nextWeight(ws, 1, s, at);
    expect(ws.w).toBe(64);
    ws = nextWeight(ws, 1, s, at);
    expect(ws.w).toBe(64);
  });
});
