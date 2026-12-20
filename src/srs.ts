import { createEmptyCard, fsrs, generatorParameters, Rating, State, type Card, type FSRS, type Grade } from 'ts-fsrs';
import type { AppData } from './store';
import type { ListKey, Progress, Skill, Word } from './types';

export { Rating, State };

export function makeScheduler(retention: number): FSRS {
  return fsrs(generatorParameters({ request_retention: retention, enable_fuzz: true, enable_short_term: true }));
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Слово попадает в «Мои слова», если оно своё или отмечено из N5/N4. */
export function isMine(w: Word, p?: Progress): boolean {
  return w.level === 'custom' || !!p?.pinned;
}

export function inEnabledLists(w: Word, p: Progress | undefined, lists: Record<ListKey, boolean>): boolean {
  if (lists.mine && isMine(w, p)) return true;
  if (w.level === 'N5') return lists.N5;
  if (w.level === 'N4') return lists.N4;
  return false;
}

export function newIntroducedToday(data: AppData, skill: Skill, now = new Date()): number {
  const today = dayKey(now);
  const firsts = new Set<string>();
  const seenBefore = new Set<string>();
  for (const e of data.log) {
    if (e.skill !== skill) continue;
    if (dayKey(new Date(e.at)) === today) {
      if (!seenBefore.has(e.wordId)) firsts.add(e.wordId);
    } else {
      seenBefore.add(e.wordId);
    }
  }
  return firsts.size;
}

export interface QueueItem {
  word: Word;
  isNew: boolean;
}

/** Слова, которые могут попасть в тренировку чтения: с кандзи, не исключены, из включённых списков. */
export function eligibleWords(data: AppData, words: Word[]): Word[] {
  return words.filter((w) => w.hasKanji && !data.progress[w.id]?.suspended && inEnabledLists(w, data.progress[w.id], data.settings.lists));
}

/** Собирает очередь тренировки чтения: сначала слова к повторению, затем новые в пределах дневной нормы. */
export function buildReadingQueue(data: AppData, words: Word[], now = new Date()): QueueItem[] {
  const { settings, progress } = data;
  const due: { word: Word; due: number }[] = [];
  const fresh: Word[] = [];
  for (const w of words) {
    if (!w.hasKanji) continue;
    const p = progress[w.id];
    if (p?.suspended) continue;
    if (!inEnabledLists(w, p, settings.lists)) continue;
    const c = p?.cards.reading;
    if (!c) fresh.push(w);
    else if (c.due.getTime() <= now.getTime()) due.push({ word: w, due: c.due.getTime() });
  }
  due.sort((a, b) => a.due - b.due);
  const slots = Math.max(0, settings.newPerDay - newIntroducedToday(data, 'reading', now));
  // «Мои слова» идут первыми среди новых: это то, что сейчас проходят на уроках.
  fresh.sort((a, b) => Number(isMine(b, progress[b.id])) - Number(isMine(a, progress[a.id])));
  let newOnes = fresh;
  if (settings.newOrder === 'random') {
    newOnes = [...fresh];
    for (let i = newOnes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [newOnes[i], newOnes[j]] = [newOnes[j], newOnes[i]];
    }
  }
  return [...due.map((d) => ({ word: d.word, isNew: false })), ...newOnes.slice(0, slots).map((word) => ({ word, isNew: true }))];
}

export function getCard(data: AppData, wordId: string, skill: Skill, now = new Date()): Card {
  return data.progress[wordId]?.cards[skill] ?? createEmptyCard(now);
}

export function applyRating(data: AppData, scheduler: FSRS, wordId: string, skill: Skill, rating: Grade, now = new Date()): Card {
  const card = getCard(data, wordId, skill, now);
  const next = scheduler.next(card, now, rating).card;
  const p = data.progress[wordId] ?? { wordId, cards: {} };
  p.cards = { ...p.cards, [skill]: next };
  data.progress[wordId] = p;
  return next;
}

/** Человекочитаемый интервал до следующего показа. */
export function formatInterval(from: Date, to: Date): string {
  const min = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
  if (min < 1) return '<1 мин';
  if (min < 60) return `${min} мин`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ч`;
  const d = Math.round(h / 24);
  if (d < 31) return `${d} дн`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo} мес`;
  return `${(d / 365).toFixed(1)} г`;
}

export function previewIntervals(data: AppData, scheduler: FSRS, wordId: string, skill: Skill, now = new Date()): Record<Grade, string> {
  const card = getCard(data, wordId, skill, now);
  const out = {} as Record<Grade, string>;
  for (const g of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as Grade[]) {
    out[g] = formatInterval(now, scheduler.next(card, now, g).card.due);
  }
  return out;
}
