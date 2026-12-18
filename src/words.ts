import builtin from './data/words.json';
import { toHiragana, isRomaji } from 'wanakana';
import type { Word } from './types';

export const BUILTIN_WORDS = builtin as Word[];

const KANJI_RE = /[\u3400-\u4dbf\u4e00-\u9fff\u3005\uf900-\ufaff]/;

export function hasKanji(s: string): boolean {
  return KANJI_RE.test(s);
}

export interface ParsedLine {
  line: string;
  form: string;
  reading: string;
  meaning: string;
  status: 'new' | 'builtin' | 'duplicate' | 'error';
  note: string;
  builtinId?: string;
}

/**
 * Разбирает вставленный список. Одна строка — одно слово:
 *   漢字 [TAB ; |] чтение [TAB ; |] перевод
 * Если разделителей нет — по пробелам: первое слово, второе, остальное — перевод.
 * Чтение можно писать ромадзи. Если слово есть в N5/N4, чтение и перевод можно не писать.
 */
export function parsePastedList(text: string, existingCustom: Word[]): ParsedLine[] {
  const byForm = new Map<string, Word>();
  for (const w of BUILTIN_WORDS) for (const f of w.forms) if (!byForm.has(f)) byForm.set(f, w);
  const customForms = new Set(existingCustom.flatMap((w) => w.forms));
  const seen = new Set<string>();
  const out: ParsedLine[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let parts: string[];
    if (/[\t;；|｜]/.test(line)) {
      parts = line.split(/\s*[\t;；|｜]\s*/);
    } else {
      const m = line.split(/[\s　]+/);
      parts = [m[0], m[1] ?? '', m.slice(2).join(' ')];
    }
    const form = (parts[0] ?? '').trim();
    let reading = (parts[1] ?? '').trim();
    let meaning = parts.slice(2).join('; ').trim();
    // Если второй столбец не похож на чтение (кириллица, латиница с пробелами), считаем его переводом.
    if (reading && /[а-яё]/i.test(reading)) {
      meaning = [reading, meaning].filter(Boolean).join('; ');
      reading = '';
    }
    if (reading && isRomaji(reading.replace(/'/g, ''))) reading = toHiragana(reading);

    const known = byForm.get(form);
    const base: ParsedLine = { line, form, reading, meaning, status: 'new', note: '' };

    if (!form) {
      out.push({ ...base, status: 'error', note: 'не удалось разобрать строку' });
    } else if (seen.has(form) || customForms.has(form)) {
      out.push({ ...base, status: 'duplicate', note: 'уже есть в «Моих словах»' });
    } else if (known && (!reading || known.readings.includes(reading))) {
      out.push({
        ...base,
        reading: reading || known.readings[0],
        meaning: meaning || known.meaningRu || known.meaningEn,
        status: 'builtin',
        note: `есть в ${known.level}, добавлю в «Мои слова» с его прогрессом`,
        builtinId: known.id,
      });
    } else if (!reading) {
      out.push({ ...base, status: 'error', note: 'нет чтения (напишите каной или ромадзи)' });
    } else if (!hasKanji(form)) {
      out.push({ ...base, status: 'new', note: 'без иероглифов — в тест на чтение не попадёт' });
    } else {
      out.push(base);
    }
    seen.add(form);
  }
  return out;
}

export function makeCustomWord(p: ParsedLine): Word {
  // Другие чтения того же написания берём из встроенных списков, если слово там есть.
  const alt = new Set<string>();
  for (const w of BUILTIN_WORDS) {
    if (!w.forms.includes(p.form)) continue;
    for (const r of [...w.readings, ...(w.altReadings ?? [])]) if (r !== p.reading) alt.add(r);
  }
  return {
    ...(alt.size ? { altReadings: [...alt] } : {}),
    id: `my-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    forms: [p.form],
    readings: [p.reading],
    meaningEn: '',
    meaningRu: p.meaning,
    level: 'custom',
    hasKanji: hasKanji(p.form),
    addedAt: new Date().toISOString(),
  };
}
