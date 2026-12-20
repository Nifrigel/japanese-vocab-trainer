/**
 * Алгоритм «весов» в духе Obenkyo.
 *
 * У каждого слова есть вес. Новое слово начинает с веса 1. Каждый тест собирается
 * случайной выборкой из всех слов выбранных списков, вероятность попасть в тест
 * пропорциональна весу. Верный ответ резко уменьшает вес, ошибка резко увеличивает.
 * Поэтому слова, в которых ошибался, попадаются намного чаще новых, а уверенно
 * выученные — редко, но не исчезают совсем.
 */
import type { Grade } from 'ts-fsrs';
import type { AppData } from './store';
import type { Settings, Skill, Word, WeightState } from './types';

export const START_WEIGHT = 1;

/** Множитель веса для оценки. «Трудно» — вдвое мягче «Хорошо», «Легко» — вдвое сильнее. */
export function factorFor(rating: Grade, s: Settings): number {
  const good = s.correctFactor;
  switch (rating) {
    case 1: return s.wrongFactor; // Снова
    case 2: return Math.sqrt(good); // Трудно
    case 4: return good * good; // Легко
    default: return good; // Хорошо
  }
}

export function nextWeight(prev: WeightState | undefined, rating: Grade, s: Settings, at: Date): WeightState {
  const w = prev?.w ?? START_WEIGHT;
  const nw = Math.min(s.maxWeight, Math.max(s.minWeight, w * factorFor(rating, s)));
  return {
    w: Math.round(nw * 10000) / 10000,
    seen: (prev?.seen ?? 0) + 1,
    wrong: (prev?.wrong ?? 0) + (rating === 1 ? 1 : 0),
    lastAt: at.toISOString(),
  };
}

export function getWeight(data: AppData, wordId: string, skill: Skill): WeightState | undefined {
  return data.progress[wordId]?.weights?.[skill];
}

export function applyWeight(data: AppData, wordId: string, skill: Skill, rating: Grade, at: Date): WeightState {
  const p = data.progress[wordId] ?? { wordId, cards: {} };
  const next = nextWeight(p.weights?.[skill], rating, data.settings, at);
  p.weights = { ...p.weights, [skill]: next };
  data.progress[wordId] = p;
  return next;
}

/** Взвешенная выборка без повторов (метод Эфрайимидиса — Спиракиса). */
export function weightedSample<T>(items: T[], weight: (t: T) => number, n: number, rnd: () => number = Math.random): T[] {
  return items
    .map((it) => ({ it, key: Math.pow(rnd() || 1e-12, 1 / Math.max(1e-9, weight(it))) }))
    .sort((a, b) => b.key - a.key)
    .slice(0, n)
    .map((x) => x.it);
}

/** Пересчитывает веса по журналу ответов: перенос прогресса со старого режима. */
export function rebuildWeightsFromLog(data: AppData) {
  for (const p of Object.values(data.progress)) delete p.weights;
  for (const e of data.log) applyWeight(data, e.wordId, e.skill, e.rating as Grade, new Date(e.at));
}

export type WeightStatus = 'new' | 'trouble' | 'learning' | 'known';

/** Проблемные — вес выше стартового (была ошибка и её ещё не «отработали»). Выученные — вес ниже 0.2. */
export function weightStatus(ws: WeightState | undefined): WeightStatus {
  if (!ws) return 'new';
  if (ws.w > START_WEIGHT) return 'trouble';
  if (ws.w < 0.2) return 'known';
  return 'learning';
}

export function pickTest(data: AppData, pool: Word[], rnd?: () => number): Word[] {
  return weightedSample(pool, (w) => getWeight(data, w.id, 'reading')?.w ?? START_WEIGHT, data.settings.testSize, rnd);
}
