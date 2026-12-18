import { describe, expect, it } from 'vitest';
import { isCorrectReading, normalizeReading } from './answer';

describe('проверка чтения', () => {
  it('принимает хирагану', () => {
    expect(isCorrectReading('あう', ['あう'])).toBe(true);
  });
  it('принимает ромадзи', () => {
    expect(isCorrectReading('kawa', ['かわ'])).toBe(true);
    expect(isCorrectReading('gakkou', ['がっこう'])).toBe(true);
    expect(isCorrectReading('shinbun', ['しんぶん'])).toBe(true);
    expect(isCorrectReading('kin\'en', ['きんえん'])).toBe(true);
  });
  it('принимает катакану', () => {
    expect(isCorrectReading('ヤマ', ['やま'])).toBe(true);
  });
  it('любое из нескольких чтений', () => {
    expect(isCorrectReading('yuku', ['いく', 'ゆく'])).toBe(true);
  });
  it('игнорирует ～ и пробелы', () => {
    expect(isCorrectReading('kai', ['～かい'])).toBe(true);
    expect(normalizeReading(' あ い ')).toBe('あい');
  });
  it('отклоняет неверное и пустое', () => {
    expect(isCorrectReading('kawa', ['かわい'])).toBe(false);
    expect(isCorrectReading('', ['あ'])).toBe(false);
  });
});

import { checkReading } from './answer';
import { BUILTIN_WORDS } from './words';

describe('другие чтения из словаря', () => {
  const aku = BUILTIN_WORDS.find((w) => w.forms[0] === '開く' && w.readings[0] === 'あく')!;
  it('開く: hiraku — это другое чтение, а не ошибка', () => {
    expect(checkReading('hiraku', aku)).toBe('alt');
    expect(checkReading('aku', aku)).toBe('correct');
    expect(checkReading('akeru', aku)).toBe('wrong');
  });
  it('上手: uwate — другое чтение', () => {
    const jouzu = BUILTIN_WORDS.find((w) => w.forms[0] === '上手')!;
    expect(checkReading('uwate', jouzu)).toBe('alt');
    expect(checkReading('jouzu', jouzu)).toBe('correct');
  });
});
