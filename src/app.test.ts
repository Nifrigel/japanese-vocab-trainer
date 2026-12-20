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

  it('по умолчанию режим весов: тест из 20 слов', () => {
    expect($('.hero .big').textContent).toBe('20');
    expect($('.hero button').textContent).toBe('Начать тест');
  });

  it('ответ сразу оценивается, прошлый ответ видно и можно переоценить', async () => {
    nav('Тренировка');
    await tick();
    const word1 = byForm($('.kanji').textContent!);
    answer(toRomaji(word1.readings[0]));
    await tick();
    // без лишнего клика: сразу следующее слово, а сверху плашка с прошлым ответом
    const word2 = byForm($('.kanji').textContent!);
    expect(word2.id).not.toBe(word1.id);
    expect($('.last').className).toContain('ok');
    expect($('.last-main').textContent).toContain(word1.readings[0]);
    expect($('.last-sub').textContent).toContain('Хорошо');
    expect($('.last-sub').textContent).toContain('вес 1.0 → 0.40');
    const c1 = data().progress[word1.id].cards.reading!;
    expect(c1.state).not.toBe(State.New);
    expect(data().log[0]).toMatchObject({ wordId: word1.id, rating: 3, correct: true });

    // ошибка — тоже сразу дальше, правильное чтение в плашке
    answer('zzz');
    await tick();
    expect($('.last').className).toContain('bad');
    expect($('.last-main').textContent).toContain(word2.readings[0]);
    expect($('.last-sub').textContent).toContain('zzz');
    const c2 = data().progress[word2.id].cards.reading!;
    expect(c2.due.getTime() - Date.now()).toBeLessThan(10 * 60_000);
    expect(data().log[1]).toMatchObject({ rating: 1, correct: false });
    expect(data().progress[word2.id].weights!.reading!.w).toBe(4);
    expect($('.last-sub').textContent).toContain('вес 1.0 → 4.0');

    // «Засчитать (опечатка)» переоценивает прошлый ответ без повторного журнала
    const shown = $('.kanji').textContent;
    $$('.regrade button').find((b) => b.textContent === 'Засчитать (опечатка)')!.click();
    await tick();
    expect(data().log.length).toBe(2);
    expect(data().log[1]).toMatchObject({ rating: 3, correct: true });
    expect(data().progress[word2.id].cards.reading!.reps).toBe(1);
    expect(data().progress[word2.id].weights!.reading).toMatchObject({ w: 0.4, seen: 1, wrong: 0 });
    expect($('.last').className).toContain('ok');
    expect($('.kanji').textContent).toBe(shown);

    // «Не знаю»
    $$('.answer-row button').find((b) => b.textContent === 'Не знаю')!.click();
    await tick();
    expect($('.last-sub').textContent).toContain('Ответ не введён');
    expect(data().log.length).toBe(3);
    expect(data().log[2].correct).toBe(false);
  });

  it('другое словарное чтение не считается ошибкой и даёт ответить ещё раз', async () => {
    const jvt = (window as unknown as { __jvt: { session: { queue: { word: unknown; isNew: boolean }[] }; render: () => void } }).__jvt;
    const aku = BUILTIN_WORDS.find((x) => x.forms[0] === '開く' && x.readings[0] === 'あく')!;
    jvt.session.queue.unshift({ word: aku, isNew: true });
    jvt.render();
    await tick();
    expect($('.kanji').textContent).toBe('開く');
    const logLen = data().log.length;
    answer('hiraku');
    await tick();
    expect($('.kanji').textContent).toBe('開く');
    expect($('.notice').textContent).toContain('загадано другое');
    expect(data().log.length).toBe(logLen);
    expect(($('input.answer') as HTMLInputElement).value).toBe('');
    answer('aku');
    await tick();
    expect(data().log.length).toBe(logLen + 1);
    expect(data().log[logLen]).toMatchObject({ wordId: aku.id, correct: true });
  });

  it('прогресс сохраняется в IndexedDB', async () => {
    await tick(50);
    const stored = await loadData();
    expect(Object.keys(stored.progress).length).toBe(4);
    expect(stored.log.length).toBe(4);
    expect(stored.log[1].correct).toBe(true);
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
