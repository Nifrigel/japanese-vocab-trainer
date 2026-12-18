import { toHiragana } from 'wanakana';

const STRIP = /[\s～~〜・()（）\-.。、,]/g;

/** Приводит ответ или эталонное чтение к хирагане без лишних символов. */
export function normalizeReading(s: string): string {
  const cleaned = s.replace(STRIP, '');
  // toHiragana переводит и ромадзи, и катакану; «ー» после катаканы
  // превращается в нужную гласную, поэтому сравнение ведём по результату.
  return toHiragana(cleaned, { passRomaji: false });
}

export function isCorrectReading(answer: string, readings: string[]): boolean {
  const a = normalizeReading(answer);
  if (!a) return false;
  return readings.some((r) => normalizeReading(r) === a);
}

export type ReadingVerdict = 'correct' | 'alt' | 'wrong';

/**
 * 'alt' — ответ совпал с другим словарным чтением того же написания
 * (например, ひらく для 開く, когда загадано あく). Это не ошибка.
 */
export function checkReading(answer: string, word: { readings: string[]; altReadings?: string[] }): ReadingVerdict {
  if (isCorrectReading(answer, word.readings)) return 'correct';
  if (word.altReadings && isCorrectReading(answer, word.altReadings)) return 'alt';
  return 'wrong';
}
