import type { Card } from 'ts-fsrs';

/** Встроенные списки и свой список. */
export type Level = 'N5' | 'N4' | 'custom';

/** Навык, который проверяется отдельно и имеет свой график повторений. */
export type Skill = 'reading' | 'meaning';

export interface Word {
  id: string;
  /** Варианты написания; первый — основной (показывается в тесте). */
  forms: string[];
  /** Допустимые чтения каной. */
  readings: string[];
  /**
   * Другие словарные чтения того же написания (по JMdict). Такой ответ не считается
   * ошибкой: приложение сообщает, что загадано другое чтение, и даёт ответить ещё раз.
   */
  altReadings?: string[];
  meaningEn: string;
  meaningRu: string;
  level: Level;
  /** Есть ли в написании иероглифы. Слова только каной не попадают в тест на чтение. */
  hasKanji: boolean;
  addedAt?: string;
}

/**
 * Прогресс по слову. Чтение и значение — два независимых навыка
 * со своими карточками FSRS. В версии 1 тренируется только чтение.
 */
export interface WeightState {
  /** Вес слова: чем больше, тем чаще оно попадает в тест. Новое слово — 1. */
  w: number;
  seen: number;
  wrong: number;
  lastAt: string;
}

export interface Progress {
  wordId: string;
  /** Карточки FSRS (режим «Интервальные повторения»). */
  cards: Partial<Record<Skill, Card>>;
  /** Веса (режим «Как в Obenkyo»). */
  weights?: Partial<Record<Skill, WeightState>>;
  /** Слово из N5/N4, которое добавлено и в «Мои слова». */
  pinned?: boolean;
  /** «Уже знаю — не показывать». */
  suspended?: boolean;
}

export interface ReviewLogEntry {
  wordId: string;
  skill: Skill;
  /** 1 Again, 2 Hard, 3 Good, 4 Easy — как в FSRS. */
  rating: number;
  correct: boolean;
  /** Что ввёл пользователь (каной после конвертации). */
  answer: string;
  /** Способ ответа: пока только ввод с клавиатуры, позже голос. */
  mode: 'typed' | 'voice';
  at: string;
}

export type ListKey = 'N5' | 'N4' | 'mine';

export type Algorithm = 'weights' | 'fsrs';

export interface Settings {
  /** Версия данных настроек, нужна для переноса прогресса между версиями. */
  version: number;
  algorithm: Algorithm;
  /** Режим весов: вопросов в одном тесте. */
  testSize: number;
  /** Режим весов: множитель веса после верного ответа («Хорошо»). */
  correctFactor: number;
  /** Режим весов: множитель веса после ошибки. */
  wrongFactor: number;
  minWeight: number;
  maxWeight: number;
  /** Режим весов: после ошибки спросить слово ещё раз в том же тесте. */
  retryInTest: boolean;
  /** Режим FSRS: новых слов в день. */
  newPerDay: number;
  retention: number;
  lists: Record<ListKey, boolean>;
  newOrder: 'list' | 'random';
}

export const SETTINGS_VERSION = 3;

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  algorithm: 'weights',
  testSize: 20,
  correctFactor: 0.4,
  wrongFactor: 4,
  minWeight: 0.02,
  maxWeight: 10,
  retryInTest: false,
  newPerDay: 10,
  retention: 0.9,
  lists: { N5: true, N4: false, mine: true },
  newOrder: 'list',
};
