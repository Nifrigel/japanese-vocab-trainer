import { createStore, get, set, del } from 'idb-keyval';
import type { Card } from 'ts-fsrs';
import { rebuildWeightsFromLog } from './weights';
import { DEFAULT_SETTINGS, SETTINGS_VERSION, type Progress, type ReviewLogEntry, type Settings, type Word } from './types';

const db = createStore('japanese-vocab-trainer', 'kv');

export interface AppData {
  settings: Settings;
  progress: Record<string, Progress>;
  customWords: Word[];
  log: ReviewLogEntry[];
}

export async function loadData(): Promise<AppData> {
  const [settings, progress, customWords, log] = await Promise.all([
    get<Settings>('settings', db),
    get<Record<string, Progress>>('progress', db),
    get<Word[]>('customWords', db),
    get<ReviewLogEntry[]>('log', db),
  ]);
  const d: AppData = {
    settings: { ...DEFAULT_SETTINGS, ...settings, lists: { ...DEFAULT_SETTINGS.lists, ...settings?.lists } },
    progress: progress ?? {},
    customWords: customWords ?? [],
    log: log ?? [],
  };
  if (migrate(d, settings?.version)) await saveAll(d);
  return d;
}

/**
 * Перенос данных со старых версий. Версия 1 знала только FSRS: веса для режима
 * «как в Obenkyo» пересчитываются по журналу ответов, прогресс FSRS остаётся как был.
 */
function migrate(d: AppData, fromVersion: number | undefined): boolean {
  const from = fromVersion ?? 1;
  if (from >= SETTINGS_VERSION) return false;
  if (from < 2) {
    d.settings.algorithm = 'weights';
  }
  if (from < 3) {
    // Версия 3: без принудительного повтора ошибки в том же тесте.
    d.settings.retryInTest = DEFAULT_SETTINGS.retryInTest;
  }
  if (from < 4) {
    // Версия 4: потолок веса 64 = 4³, три ошибки подряд.
    d.settings.maxWeight = DEFAULT_SETTINGS.maxWeight;
  }
  rebuildWeightsFromLog(d);
  d.settings.version = SETTINGS_VERSION;
  return true;
}

export const saveSettings = (s: Settings) => set('settings', s, db);
export const saveProgress = (p: Record<string, Progress>) => set('progress', p, db);
export const saveCustomWords = (w: Word[]) => set('customWords', w, db);
export const saveLog = (l: ReviewLogEntry[]) => set('log', l, db);

export async function saveAll(d: AppData) {
  await Promise.all([saveSettings(d.settings), saveProgress(d.progress), saveCustomWords(d.customWords), saveLog(d.log)]);
}

export async function clearAll() {
  await Promise.all(['settings', 'progress', 'customWords', 'log'].map((k) => del(k, db)));
}

// ---------- Экспорт / импорт ----------

const EXPORT_FORMAT = 'japanese-vocab-trainer';
const EXPORT_VERSION = 1;

export function exportJson(d: AppData): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date().toISOString(), ...d }, null, 1);
}

function reviveCard(c: Card): Card {
  return {
    ...c,
    due: new Date(c.due),
    last_review: c.last_review ? new Date(c.last_review) : undefined,
  };
}

export function parseImport(text: string): AppData {
  const raw = JSON.parse(text);
  if (raw?.format !== EXPORT_FORMAT) throw new Error('Это не файл экспорта этого приложения.');
  const progress: Record<string, Progress> = {};
  for (const [id, p] of Object.entries<Progress>(raw.progress ?? {})) {
    const cards: Progress['cards'] = {};
    for (const [skill, c] of Object.entries(p.cards ?? {})) {
      if (c) cards[skill as keyof Progress['cards']] = reviveCard(c as Card);
    }
    progress[id] = { ...p, cards };
  }
  const d: AppData = {
    settings: { ...DEFAULT_SETTINGS, ...raw.settings, lists: { ...DEFAULT_SETTINGS.lists, ...raw.settings?.lists } },
    progress,
    customWords: raw.customWords ?? [],
    log: raw.log ?? [],
  };
  migrate(d, raw.settings?.version);
  return d;
}
