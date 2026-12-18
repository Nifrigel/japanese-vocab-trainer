// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { State } from 'ts-fsrs';
import { toRomaji } from 'wanakana';
import type { AppData } from './store';
import { exportJson, loadData, parseImport } from './store';
import { BUILTIN_WORDS } from './words';

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
const $$ = (sel: string) => Array.from(document.querySelectorAll(sel)) as HTMLElement[];
const nav = (label: string) => $$('nav button').find((b) => b.textContent === label)!.click();
const data = () => (window as unknown as { __jvt: { data: AppData } }).__jvt.data;
const byForm = (f: string) => BUILTIN_WORDS.find((w) => w.forms[0] === f)!;

function answer(text: string) {
  const input = $('input.answer') as HTMLInputElement;
  input.value = text;
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}
const pressDoc = (key: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

describe('приложение в браузере (happy-dom)', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('./main');
    await tick(100);
  });

  it('главная показывает 10 новых слов', () => {
    expect($('.hero .big').textContent).toBe('10');
  });

  it('верный ответ ромадзи, неверный ответ и «Не знаю»', async () => {
    nav('Тренировка');
    await tick();
    const word1 = byForm($('.kanji').textContent!);
    answer(toRomaji(word1.readings[0]));
    await tick();
    expect($('.verdict').textContent).toContain('Верно');
    pressDoc('Enter');
    await tick();
    const c1 = data().progress[word1.id].cards.reading!;
    expect(c1.state).not.toBe(State.New);
    expect(c1.due.getTime()).toBeGreaterThan(Date.now());

    const word2 = byForm($('.kanji').textContent!);
    expect(word2.id).not.toBe(word1.id);
    answer('zzz');
    await tick();
    expect($('.verdict').textContent).toContain('Неверно');
    expect($('.details .reading').textContent).toContain(word2.readings[0]);
    pressDoc('Enter');
    await tick();
    const c2 = data().progress[word2.id].cards.reading!;
    expect(c2.due.getTime() - Date.now()).toBeLessThan(10 * 60_000);
    expect(data().log.map((e) => e.correct)).toEqual([true, false]);

    $$('.answer-row button').find((b) => b.textContent === 'Не знаю')!.click();
    await tick();
    expect($('.verdict').textContent).toContain('Не вспомнил');
    pressDoc('Enter');
    await tick();
    expect(data().log.length).toBe(3);
    // все три слова ещё в шаге обучения (повтор через минуты), поэтому вернулись в очередь: 7 + 3
    expect($('.meta').textContent).toContain('осталось 10');
  });

  it('прогресс сохраняется в IndexedDB', async () => {
    await tick(50);
    const stored = await loadData();
    expect(Object.keys(stored.progress).length).toBe(3);
    expect(stored.log.length).toBe(3);
    expect(stored.progress[stored.log[0].wordId].cards.reading!.due).toBeInstanceOf(Date);
  });

  it('добавление своих слов', async () => {
    nav('Добавить');
    await tick();
    ($('textarea') as HTMLTextAreaElement).value = '雰囲気\tふんいき\tатмосфера\n会う\nабракадабра';
    $$('button').find((b) => b.textContent === 'Проверить список')!.click();
    await tick();
    expect($$('.preview tbody tr').length).toBe(3);
    $$('.preview button').find((b) => b.textContent?.startsWith('Добавить 2'))!.click();
    await tick(50);
    expect(data().customWords.map((w) => w.forms[0])).toEqual(['雰囲気']);
    const stored = await loadData();
    expect(stored.customWords.length).toBe(1);
    expect(Object.values(stored.progress).some((p) => p.pinned)).toBe(true);
  });

  it('список слов с поиском по ромадзи', async () => {
    nav('Слова');
    await tick();
    const search = $('.filters input') as HTMLInputElement;
    search.value = 'kawa';
    search.dispatchEvent(new Event('input'));
    await tick();
    expect($$('.wordtable tbody tr').some((tr) => tr.textContent!.includes('川'))).toBe(true);
  });

  it('экспорт и импорт сохраняют даты', () => {
    const back = parseImport(exportJson(data()));
    const id = data().log[0].wordId;
    expect(back.progress[id].cards.reading!.due.getTime()).toBe(data().progress[id].cards.reading!.due.getTime());
    expect(back.customWords.length).toBe(1);
  });
});
