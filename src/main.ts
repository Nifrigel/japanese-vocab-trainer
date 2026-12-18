import './style.css';
import { bind as bindKana, toHiragana } from 'wanakana';
import type { Card, Grade } from 'ts-fsrs';
import { h } from './dom';
import { checkReading } from './answer';
import { clearAll, exportJson, loadData, parseImport, saveAll, saveCustomWords, saveLog, saveProgress, saveSettings, type AppData } from './store';
import {
  applyRating, buildReadingQueue, dayKey, formatInterval, inEnabledLists, isMine, makeScheduler,
  newIntroducedToday, Rating, State, type QueueItem,
} from './srs';
import type { ListKey, Word } from './types';
import { BUILTIN_WORDS, makeCustomWord, parsePastedList, type ParsedLine } from './words';

let data: AppData;
let scheduler = makeScheduler(0.9);
const app = document.getElementById('app')!;

const allWords = (): Word[] => [...BUILTIN_WORDS, ...data.customWords];
const meaningOf = (w: Word) => w.meaningRu || w.meaningEn;

type View = 'home' | 'train' | 'words' | 'add' | 'settings';
let currentView: View = 'home';
let keyHandler: ((e: KeyboardEvent) => void) | null = null;

function setKeyHandler(fn: ((e: KeyboardEvent) => void) | null) {
  keyHandler = fn;
}
document.addEventListener('keydown', (e) => keyHandler?.(e));

function navigate(v: View) {
  if (v !== 'train') { session = null; last = null; }
  currentView = v;
  setKeyHandler(null);
  render();
}

function render() {
  app.replaceChildren(
    h('header', { class: 'top' },
      h('div', { class: 'brand' }, '単語 ', h('span', null, 'тренажёр лексики')),
      h('nav', null,
        ...([['home', 'Главная'], ['train', 'Тренировка'], ['words', 'Слова'], ['add', 'Добавить'], ['settings', 'Настройки']] as [View, string][])
          .map(([v, label]) => h('button', { class: v === currentView ? 'active' : '', onclick: () => navigate(v) }, label)),
      ),
    ),
    h('main', null, viewFor(currentView)),
  );
}

function viewFor(v: View): Node {
  switch (v) {
    case 'home': return homeView();
    case 'train': return trainView();
    case 'words': return wordsView();
    case 'add': return addView();
    case 'settings': return settingsView();
  }
}

// ---------- Главная ----------

function listStats(filter: (w: Word) => boolean) {
  const now = Date.now();
  let total = 0, studied = 0, due = 0, mature = 0;
  for (const w of allWords()) {
    if (!w.hasKanji || !filter(w)) continue;
    total++;
    const c = data.progress[w.id]?.cards.reading;
    if (!c || data.progress[w.id]?.suspended) continue;
    studied++;
    if (c.due.getTime() <= now) due++;
    if (c.state === State.Review && c.stability >= 21) mature++;
  }
  return { total, studied, due, mature };
}

function homeView(): Node {
  const queue = buildReadingQueue(data, allWords());
  const dueCount = queue.filter((q) => !q.isNew).length;
  const newCount = queue.length - dueCount;
  const today = dayKey(new Date());
  const todayLog = data.log.filter((e) => dayKey(new Date(e.at)) === today);
  const weekAgo = Date.now() - 7 * 86400_000;
  const week = data.log.filter((e) => new Date(e.at).getTime() >= weekAgo);
  const acc = week.length ? Math.round((100 * week.filter((e) => e.correct).length) / week.length) : null;

  const rows: [string, (w: Word) => boolean][] = [
    ['N5', (w) => w.level === 'N5'],
    ['N4', (w) => w.level === 'N4'],
    ['Мои слова', (w) => isMine(w, data.progress[w.id])],
  ];

  return h('section', { class: 'home' },
    h('div', { class: 'hero' },
      h('div', { class: 'big' }, String(queue.length)),
      h('div', null, queue.length
        ? `слов ждут тренировки: ${dueCount} к повторению и ${newCount} новых`
        : 'На сегодня всё. Можно добавить новые слова или увеличить норму в настройках.'),
      queue.length ? h('button', { class: 'primary', onclick: () => navigate('train') }, 'Начать тренировку') : null,
    ),
    h('div', { class: 'cards' },
      h('div', { class: 'stat' }, h('b', null, String(todayLog.length)), 'ответов сегодня'),
      h('div', { class: 'stat' }, h('b', null, String(newIntroducedToday(data, 'reading'))), `новых сегодня из ${data.settings.newPerDay}`),
      h('div', { class: 'stat' }, h('b', null, acc === null ? '—' : `${acc}%`), 'верных за 7 дней'),
    ),
    h('table', { class: 'levels' },
      h('thead', null, h('tr', null, h('th', null, 'Список'), h('th', null, 'Слов с кандзи'), h('th', null, 'Начато'), h('th', null, 'Выучено прочно'), h('th', null, 'К повторению'))),
      h('tbody', null, rows.map(([name, f]) => {
        const s = listStats(f);
        return h('tr', null, h('td', null, name), h('td', null, String(s.total)), h('td', null, String(s.studied)), h('td', null, String(s.mature)), h('td', null, String(s.due)));
      })),
    ),
    h('p', { class: 'hint' }, '«Выучено прочно» — слово в фазе повторения с интервалом памяти от трёх недель. В тренировку сейчас входят: ',
      enabledListsLabel(), '. Изменить можно в настройках.'),
  );
}

function enabledListsLabel(): string {
  const names: Record<ListKey, string> = { N5: 'N5', N4: 'N4', mine: 'Мои слова' };
  const on = (Object.keys(names) as ListKey[]).filter((k) => data.settings.lists[k]).map((k) => names[k]);
  return on.length ? on.join(', ') : 'ничего (включите хотя бы один список)';
}

// ---------- Тренировка ----------

interface Session {
  queue: QueueItem[];
  done: number;
  /** Слова, по которым уже был первый ответ в этой тренировке. */
  seen: Set<string>;
  /** Верно с первого раза. */
  correct: number;
}
let session: Session | null = null;

/** Последний ответ: оценка уже применена, но её можно поменять. */
interface LastAnswer {
  word: Word;
  answer: string;
  /** Как ответ был проверен изначально. */
  typedCorrect: boolean;
  rating: Grade;
  before: Card | undefined;
  at: Date;
  logIndex: number;
  /** Элемент, который вернул слово в очередь этой тренировки (если вернул). */
  requeued: QueueItem | null;
  firstInSession: boolean;
}
let last: LastAnswer | null = null;

const REQUEUE_WITHIN_MS = 20 * 60_000;
const GRADE_LABEL: Record<Grade, string> = {
  [Rating.Again]: 'Снова',
  [Rating.Hard]: 'Трудно',
  [Rating.Good]: 'Хорошо',
  [Rating.Easy]: 'Легко',
} as Record<Grade, string>;

/** Ставит оценку слову, пишет журнал и при необходимости возвращает слово в очередь. */
function gradeWord(s: Session, w: Word, rating: Grade, answer: string, typedCorrect: boolean) {
  const at = new Date();
  const before = data.progress[w.id]?.cards.reading;
  const card = applyRating(data, scheduler, w.id, 'reading', rating, at);
  data.log.push({ wordId: w.id, skill: 'reading', rating, correct: rating !== Rating.Again, answer, mode: 'typed', at: at.toISOString() });
  const firstInSession = !s.seen.has(w.id);
  if (firstInSession) {
    s.seen.add(w.id);
    if (rating !== Rating.Again) s.correct++;
  }
  s.done++;
  let requeued: QueueItem | null = null;
  // Если FSRS просит показать слово снова в ближайшие минуты — оставляем его в этой тренировке.
  if (card.due.getTime() - at.getTime() < REQUEUE_WITHIN_MS) {
    requeued = { word: w, isNew: false };
    s.queue.splice(Math.min(s.queue.length, 4), 0, requeued);
  }
  last = { word: w, answer, typedCorrect, rating, before, at, logIndex: data.log.length - 1, requeued, firstInSession };
  void saveProgress(data.progress);
  void saveLog(data.log);
}

/** Меняет оценку последнего ответа: откатывает карточку и пересчитывает с новой оценкой. */
function regradeLast(s: Session, rating: Grade) {
  const l = last;
  if (!l || l.rating === rating) return;
  const p = data.progress[l.word.id];
  if (l.before) p.cards.reading = l.before;
  else delete p.cards.reading;
  const card = applyRating(data, scheduler, l.word.id, 'reading', rating, l.at);
  const entry = data.log[l.logIndex];
  entry.rating = rating;
  entry.correct = rating !== Rating.Again;
  if (l.firstInSession) s.correct += Number(rating !== Rating.Again) - Number(l.rating !== Rating.Again);
  const wantRequeue = card.due.getTime() - l.at.getTime() < REQUEUE_WITHIN_MS;
  if (l.requeued && !wantRequeue) {
    const i = s.queue.indexOf(l.requeued);
    // Слово, которое уже на экране, не убираем: на него просто ответят ещё раз.
    if (i > 0) s.queue.splice(i, 1);
    l.requeued = null;
  } else if (!l.requeued && wantRequeue) {
    l.requeued = { word: l.word, isNew: false };
    s.queue.splice(Math.min(s.queue.length, 4), 0, l.requeued);
  }
  l.rating = rating;
  void saveProgress(data.progress);
  void saveLog(data.log);
}

function trainView(): Node {
  if (!session) {
    const queue = buildReadingQueue(data, allWords());
    if (!queue.length) {
      return h('section', { class: 'train done' }, h('h2', null, 'Сейчас нечего повторять'),
        h('p', null, 'Все слова к повторению пройдены, дневная норма новых слов выбрана.'),
        h('button', { onclick: () => navigate('settings') }, 'Изменить норму или списки'));
    }
    session = { queue, done: 0, seen: new Set(), correct: 0 };
    last = null;
  }
  const s = session;
  if (s.queue.length === 0) {
    const more = buildReadingQueue(data, allWords()).length;
    return h('section', { class: 'train done' },
      lastAnswerPanel(s, () => render()),
      h('h2', null, 'Тренировка закончена'),
      h('p', null, `Ответов: ${s.done}, верно с первого раза: ${s.correct} из ${s.seen.size}.`),
      h('div', { class: 'row center' },
        h('button', { class: 'primary', onclick: () => navigate('home') }, 'На главную'),
        more ? h('button', { onclick: () => { session = null; last = null; render(); } }, `Ещё ${more}`) : null),
    );
  }
  return questionView(s);
}

/** Плашка с прошлым ответом и возможностью поменять оценку. */
function lastAnswerPanel(s: Session, onChange: () => void): Node | null {
  const l = last;
  if (!l) return null;
  const w = l.word;
  const ok = l.rating !== Rating.Again;
  const card = data.progress[w.id]?.cards.reading;
  const options = h('div', { class: 'regrade', hidden: true });
  const fill = () => {
    options.replaceChildren(...([Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as Grade[]).map((g) => {
      const label = g === Rating.Good && !l.typedCorrect ? 'Засчитать (опечатка)' : GRADE_LABEL[g];
      return h('button', { class: `small${g === l.rating ? ' current' : ''}`, onclick: () => { regradeLast(s, g); onChange(); } }, label);
    }));
  };
  fill();
  return h('div', { class: `last ${ok ? 'ok' : 'bad'}` },
    h('div', { class: 'last-main' },
      h('span', { class: 'mark' }, ok ? '✓' : '✗'),
      h('span', { class: 'jp', lang: 'ja' }, w.forms[0]),
      h('span', { class: 'jp reading', lang: 'ja' }, w.readings.join('・')),
      h('span', { class: 'mean' }, meaningOf(w)),
    ),
    h('div', { class: 'last-sub' },
      l.answer ? h('span', null, 'Ваш ответ: ', h('b', { lang: 'ja' }, l.answer)) : h('span', null, 'Ответ не введён'),
      h('span', null, `Оценка: ${GRADE_LABEL[l.rating]}`, card ? ` · снова через ${formatInterval(l.at, card.due)}` : ''),
      h('button', { class: 'small link', onclick: () => { options.hidden = !options.hidden; } }, 'Изменить оценку'),
    ),
    options,
  );
}

function questionView(s: Session): Node {
  const item = s.queue[0];
  const w = item.word;
  const input = h('input', { class: 'answer', type: 'text', placeholder: 'чтение: каной или ромадзи', autocomplete: 'off', spellcheck: false, lang: 'ja' }) as HTMLInputElement;
  bindKana(input, { IMEMode: 'toHiragana' });
  const notice = h('div', { class: 'notice' });
  const panelSlot = h('div', { class: 'last-slot' });
  const meta = h('div', { class: 'meta' });
  const bar = h('div', { class: 'bar' });
  const refresh = () => {
    panelSlot.replaceChildren(lastAnswerPanel(s, refresh) ?? '');
    meta.textContent = `${item.isNew ? 'новое слово' : 'повторение'} · ${w.level === 'custom' ? 'мои слова' : w.level} · осталось ${s.queue.length}`;
    bar.style.width = `${(100 * s.done) / Math.max(1, s.done + s.queue.length)}%`;
  };
  refresh();

  let done = false;
  const next = (rating: Grade, answer: string, typedCorrect: boolean) => {
    if (done) return;
    done = true;
    s.queue.shift();
    gradeWord(s, w, rating, answer, typedCorrect);
    render();
  };

  const submit = (giveUp = false) => {
    if (done) return;
    const raw = giveUp ? '' : toHiragana(input.value.trim());
    if (!giveUp && !raw) { input.focus(); return; }
    const verdict = giveUp ? 'wrong' : checkReading(raw, w);
    if (verdict === 'alt') {
      // Чтение существует, но загадано другое: не ошибка, даём ответить ещё раз.
      notice.replaceChildren(
        h('b', { lang: 'ja' }, raw), ` — тоже чтение ${w.forms[0]}, но здесь загадано другое. `,
        h('span', { class: 'hint' }, 'Подсказка: ', meaningOf(w)),
      );
      input.value = '';
      input.focus();
      return;
    }
    next(verdict === 'correct' ? Rating.Good : Rating.Again, raw, verdict === 'correct');
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); submit(); }
  });
  setKeyHandler(null);
  queueMicrotask(() => input.focus());

  return h('section', { class: 'train' },
    h('div', { class: 'progress' }, bar),
    panelSlot,
    meta,
    h('div', { class: 'kanji', lang: 'ja' }, w.forms[0]),
    h('div', { class: 'answer-row' }, input,
      h('button', { class: 'primary', onclick: () => submit() }, 'Проверить'),
      h('button', { onclick: () => submit(true) }, 'Не знаю')),
    notice,
  );
}


// ---------- Слова ----------

let wordsFilter = { q: '', level: 'all', status: 'all' };

function statusOf(w: Word): { key: string; label: string } {
  const p = data.progress[w.id];
  if (!w.hasKanji) return { key: 'kana', label: 'только кана' };
  if (p?.suspended) return { key: 'suspended', label: 'исключено' };
  const c = p?.cards.reading;
  if (!c) return { key: 'new', label: 'новое' };
  if (c.state === State.Review && c.stability >= 21) return { key: 'mature', label: 'выучено' };
  if (c.state === State.Review) return { key: 'review', label: 'повторяется' };
  return { key: 'learning', label: 'изучается' };
}

function wordsView(): Node {
  const tbody = h('tbody');
  const count = h('span', { class: 'hint' });
  const redraw = () => {
    const q = wordsFilter.q.trim().toLowerCase();
    const qKana = q ? toHiragana(q) : '';
    const list = allWords().filter((w) => {
      if (wordsFilter.level === 'mine' ? !isMine(w, data.progress[w.id]) : wordsFilter.level !== 'all' && w.level !== wordsFilter.level) return false;
      if (wordsFilter.status !== 'all' && statusOf(w).key !== wordsFilter.status) return false;
      if (!q) return true;
      return w.forms.some((f) => f.includes(q)) || w.readings.some((r) => r.includes(qKana)) ||
        w.meaningRu.toLowerCase().includes(q) || w.meaningEn.toLowerCase().includes(q);
    });
    count.textContent = `Найдено: ${list.length}`;
    tbody.replaceChildren(...list.slice(0, 300).map(wordRow));
    if (list.length > 300) tbody.append(h('tr', null, h('td', { colspan: 6, class: 'hint' }, 'Показаны первые 300. Уточните поиск.')));
  };
  const wordRow = (w: Word) => {
    const p = data.progress[w.id];
    const c = p?.cards.reading;
    const st = statusOf(w);
    const actions = h('td', { class: 'actions' });
    const act = (label: string, fn: () => void) => h('button', { class: 'small', onclick: () => { fn(); void saveProgress(data.progress); redraw(); } }, label);
    if (w.hasKanji) {
      actions.append(p?.suspended
        ? act('Вернуть', () => { data.progress[w.id].suspended = false; })
        : act('Знаю', () => { data.progress[w.id] = { ...(p ?? { wordId: w.id, cards: {} }), suspended: true }; }));
      if (c) actions.append(act('Сбросить', () => { delete data.progress[w.id].cards.reading; }));
    }
    if (w.level !== 'custom') {
      actions.append(p?.pinned
        ? act('Убрать из моих', () => { data.progress[w.id].pinned = false; })
        : act('В мои', () => { data.progress[w.id] = { ...(p ?? { wordId: w.id, cards: {} }), pinned: true }; }));
    } else {
      actions.append(h('button', { class: 'small danger', onclick: () => {
        if (!confirm(`Удалить «${w.forms[0]}» из моих слов вместе с прогрессом?`)) return;
        data.customWords = data.customWords.filter((x) => x.id !== w.id);
        delete data.progress[w.id];
        void saveCustomWords(data.customWords); void saveProgress(data.progress); redraw();
      } }, 'Удалить'));
    }
    return h('tr', null,
      h('td', { class: 'jp', lang: 'ja' }, w.forms.join('・')),
      h('td', { lang: 'ja' }, w.readings.join('・')),
      h('td', { class: 'mean' }, meaningOf(w), w.meaningRu && w.meaningEn ? h('div', { class: 'meaning-en' }, w.meaningEn) : null),
      h('td', null, w.level === 'custom' ? 'мои' : w.level, p?.pinned ? ' ★' : ''),
      h('td', null, h('span', { class: `badge ${st.key}` }, st.label), c ? h('div', { class: 'hint' }, `след.: ${formatInterval(new Date(), c.due)}`) : null),
      actions,
    );
  };
  const sel = (key: 'level' | 'status', opts: [string, string][]) => h('select', {
    onchange: (e: Event) => { wordsFilter[key] = (e.target as HTMLSelectElement).value; redraw(); },
  }, opts.map(([v, l]) => h('option', { value: v, selected: wordsFilter[key] === v }, l)));
  const search = h('input', { type: 'search', placeholder: 'поиск: кандзи, чтение, ромадзи или перевод', value: wordsFilter.q,
    oninput: (e: Event) => { wordsFilter.q = (e.target as HTMLInputElement).value; redraw(); } });
  redraw();
  return h('section', { class: 'words' },
    h('div', { class: 'filters' }, search,
      sel('level', [['all', 'Все списки'], ['N5', 'N5'], ['N4', 'N4'], ['mine', 'Мои слова']]),
      sel('status', [['all', 'Любой статус'], ['new', 'Новые'], ['learning', 'Изучаются'], ['review', 'Повторяются'], ['mature', 'Выучены'], ['suspended', 'Исключены'], ['kana', 'Только кана']]),
      count),
    h('table', { class: 'wordtable' },
      h('thead', null, h('tr', null, ...['Слово', 'Чтение', 'Значение', 'Список', 'Статус', ''].map((t) => h('th', null, t)))),
      tbody),
  );
}

// ---------- Добавить ----------

function addView(): Node {
  const ta = h('textarea', { rows: 10, placeholder: '雰囲気\tふんいき\tатмосфера\n経験; keiken; опыт\n会う\n…' }) as HTMLTextAreaElement;
  const preview = h('div', { class: 'preview' });
  let parsed: ParsedLine[] = [];
  const doPreview = () => {
    parsed = parsePastedList(ta.value, data.customWords);
    const addable = parsed.filter((p) => p.status === 'new' || p.status === 'builtin');
    preview.replaceChildren(h('div', null,
      parsed.length ? h('table', { class: 'wordtable' },
        h('thead', null, h('tr', null, ...['Слово', 'Чтение', 'Перевод', ''].map((t) => h('th', null, t)))),
        h('tbody', null, parsed.map((p) => h('tr', { class: p.status },
          h('td', { class: 'jp', lang: 'ja' }, p.form), h('td', { lang: 'ja' }, p.reading), h('td', null, p.meaning),
          h('td', { class: 'hint' }, p.note || 'новое слово'))))) : null,
      addable.length ? h('button', { class: 'primary', onclick: doAdd }, `Добавить ${addable.length} в «Мои слова»`) : null,
    ));
  };
  const doAdd = async () => {
    let added = 0, pinned = 0;
    for (const p of parsed) {
      if (p.status === 'new') { data.customWords.push(makeCustomWord(p)); added++; }
      else if (p.status === 'builtin' && p.builtinId) {
        const old = data.progress[p.builtinId];
        data.progress[p.builtinId] = { ...(old ?? { wordId: p.builtinId, cards: {} }), pinned: true };
        pinned++;
      }
    }
    await saveCustomWords(data.customWords);
    await saveProgress(data.progress);
    ta.value = '';
    preview.replaceChildren(h('p', { class: 'verdict ok' }, `Готово: ${added} новых слов, ${pinned} из встроенных списков отмечены как мои.`));
  };
  return h('section', { class: 'add' },
    h('h2', null, 'Добавить свои слова'),
    h('p', null, 'По одному слову в строке: написание, чтение, перевод. Разделитель — табуляция (можно вставить прямо из таблицы), «;» или «|». ',
      'Чтение можно писать ромадзи. Если слово есть в N5/N4, достаточно написать только его, чтение и перевод подставятся сами, а прогресс сохранится.'),
    ta,
    h('div', null, h('button', { onclick: doPreview }, 'Проверить список')),
    preview,
  );
}

// ---------- Настройки ----------

function settingsView(): Node {
  const s = data.settings;
  const save = async () => { await saveSettings(s); scheduler = makeScheduler(s.retention); };
  const check = (k: ListKey, label: string) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: s.lists[k], onchange: (e: Event) => { s.lists[k] = (e.target as HTMLInputElement).checked; void save(); } }), label);
  const fileInput = h('input', { type: 'file', accept: 'application/json', style: 'display:none', onchange: async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const imported = parseImport(await f.text());
      if (!confirm('Заменить текущие слова и прогресс данными из файла?')) return;
      data = imported;
      await saveAll(data);
      scheduler = makeScheduler(data.settings.retention);
      alert('Импорт завершён.');
      render();
    } catch (err) {
      alert(`Не удалось импортировать: ${(err as Error).message}`);
    }
  } }) as HTMLInputElement;

  return h('section', { class: 'settings' },
    h('h2', null, 'Настройки'),
    h('div', { class: 'field' }, h('div', null, 'Списки в тренировке'), check('N5', 'N5'), check('N4', 'N4'), check('mine', 'Мои слова')),
    h('label', { class: 'field' }, 'Новых слов в день',
      h('input', { type: 'number', min: 0, max: 200, value: s.newPerDay, onchange: (e: Event) => { s.newPerDay = Math.max(0, Number((e.target as HTMLInputElement).value) || 0); void save(); } })),
    h('label', { class: 'field' }, 'Порядок новых слов',
      h('select', { onchange: (e: Event) => { s.newOrder = (e.target as HTMLSelectElement).value as 'list' | 'random'; void save(); } },
        h('option', { value: 'list', selected: s.newOrder === 'list' }, 'по списку'),
        h('option', { value: 'random', selected: s.newOrder === 'random' }, 'случайно'))),
    h('label', { class: 'field' }, 'Желаемая доля вспоминаемых слов (FSRS)',
      h('select', { onchange: (e: Event) => { s.retention = Number((e.target as HTMLSelectElement).value); void save(); } },
        [0.8, 0.85, 0.9, 0.93, 0.95].map((r) => h('option', { value: r, selected: s.retention === r }, `${Math.round(r * 100)}%`)))),
    h('p', { class: 'hint' }, 'Чем выше доля, тем чаще повторения. 90% — разумное значение по умолчанию.'),
    h('h3', null, 'Резервная копия'),
    h('p', { class: 'hint' }, 'Прогресс хранится в этом браузере. Экспорт сохраняет его в файл, импорт восстанавливает, например на другом компьютере.'),
    h('div', { class: 'row' },
      h('button', { onclick: () => {
        const blob = new Blob([exportJson(data)], { type: 'application/json' });
        const a = h('a', { href: URL.createObjectURL(blob), download: `japanese-vocab-${dayKey(new Date())}.json` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      } }, 'Экспорт в JSON'),
      h('button', { onclick: () => fileInput.click() }, 'Импорт из JSON'),
      fileInput,
      h('button', { class: 'danger', onclick: async () => {
        if (!confirm('Удалить весь прогресс и свои слова? Это нельзя отменить.')) return;
        await clearAll();
        data = await loadData();
        render();
      } }, 'Сбросить всё'),
    ),
    h('p', { class: 'hint' }, `Слов в базе: N5 — ${BUILTIN_WORDS.filter((w) => w.level === 'N5').length}, N4 — ${BUILTIN_WORDS.filter((w) => w.level === 'N4').length}, моих — ${data.customWords.length}. `,
      `Слов в выбранных списках с кандзи: ${allWords().filter((w) => w.hasKanji && inEnabledLists(w, data.progress[w.id], s.lists)).length}.`),
  );
}

// ---------- Запуск ----------

(async () => {
  data = await loadData();
  scheduler = makeScheduler(data.settings.retention);
  render();
  // Для отладки и автотестов.
  (window as unknown as Record<string, unknown>).__jvt = { get data() { return data; }, get session() { return session; }, render };
})();
