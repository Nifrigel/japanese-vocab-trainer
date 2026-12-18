import { describe, expect, it } from 'vitest';
import { applyRating, buildReadingQueue, makeScheduler, Rating } from './srs';
import { DEFAULT_SETTINGS, type Word } from './types';
import type { AppData } from './store';
import { BUILTIN_WORDS, parsePastedList } from './words';

function data(): AppData {
  return { settings: structuredClone(DEFAULT_SETTINGS), progress: {}, customWords: [], log: [] };
}

describe('очередь и FSRS', () => {
  it('новые слова ограничены дневной нормой, слова без кандзи не берутся', () => {
    const d = data();
    const q = buildReadingQueue(d, BUILTIN_WORDS);
    expect(q.length).toBe(DEFAULT_SETTINGS.newPerDay);
    expect(q.every((i) => i.word.hasKanji && i.word.level === 'N5')).toBe(true);
  });

  it('ошибка возвращает слово скоро, «хорошо» отодвигает дальше', () => {
    const d = data();
    const s = makeScheduler(0.9);
    const now = new Date('2026-12-18T10:00:00Z');
    const w = BUILTIN_WORDS.find((x) => x.hasKanji)!;
    const again = applyRating(d, s, w.id, 'reading', Rating.Again, now);
    expect(again.due.getTime() - now.getTime()).toBeLessThan(10 * 60_000);
    let c = again;
    let t = now;
    for (let i = 0; i < 4; i++) {
      t = new Date(c.due.getTime() + 1000);
      c = applyRating(d, s, w.id, 'reading', Rating.Good, t);
    }
    expect(c.due.getTime() - t.getTime()).toBeGreaterThan(24 * 3600_000);
    expect(d.progress[w.id].cards.meaning).toBeUndefined();
  });

  it('слово к повторению попадает в очередь раньше новых', () => {
    const d = data();
    const s = makeScheduler(0.9);
    const now = new Date('2026-12-18T10:00:00Z');
    const w = BUILTIN_WORDS.filter((x) => x.hasKanji)[50];
    applyRating(d, s, w.id, 'reading', Rating.Again, now);
    const later = new Date(now.getTime() + 3600_000);
    const q = buildReadingQueue(d, BUILTIN_WORDS, later);
    expect(q[0].word.id).toBe(w.id);
    expect(q[0].isNew).toBe(false);
  });
});

describe('вставка своего списка', () => {
  it('разбирает разные форматы', () => {
    const r = parsePastedList('猫\tねこ\tкошка\n犬; inu; собака\n会う\n電車 densha поезд метро\n醍醐味\n', [] as Word[]);
    expect(r.map((x) => x.status)).toEqual(['builtin', 'builtin', 'builtin', 'builtin', 'error']);
    const r2 = parsePastedList('雰囲気 ふんいき атмосфера', []);
    expect(r2[0]).toMatchObject({ status: 'new', reading: 'ふんいき', meaning: 'атмосфера' });
  });
});
