"""Собирает src/data/words.json из списков JLPT N5/N4 и русских значений JMdict.

Использование:
  python3 scripts/build_words.py <n5.csv> <n4.csv> <jmdict-rus.json.zip> <jmdict-eng.json.zip>

Источники:
  * n5.csv, n4.csv — https://github.com/jamsinclair/open-anki-jlpt-decks (src/), MIT;
    данные восходят к спискам Джонатана Уоллера (tanos.co.uk, CC BY).
  * jmdict-eng-*.json.zip — полный JMdict, из него берутся другие чтения того же написания
    (например, 開く: あく и ひらく), чтобы не засчитывать их как ошибку.
  * jmdict-rus-*.json.zip — https://github.com/scriptin/jmdict-simplified (релизы),
    производное от JMdict (EDRDG), CC BY-SA 4.0.
"""
import csv, json, re, sys, zipfile

KANJI_RE = re.compile(r'[\u3400-\u4dbf\u4e00-\u9fff\u3005\uf900-\ufaff]')
TILDE = '～~'


def split_forms(s):
    return [p.strip() for p in s.split(';') if p.strip()]


def clean(s):
    # убираем ～ и пробелы для сопоставления со словарём
    return ''.join(ch for ch in s if ch not in TILDE and not ch.isspace())


def load_rus(path):
    z = zipfile.ZipFile(path)
    data = json.loads(z.read(z.namelist()[0]))
    by_kanji, by_kana = {}, {}
    for w in data['words']:
        for k in w['kanji']:
            by_kanji.setdefault(k['text'], []).append(w)
        for k in w['kana']:
            by_kana.setdefault(k['text'], []).append(w)
    return by_kanji, by_kana


JP_RE = re.compile(r'[\u3040-\u30ff\u3400-\u9fff]')


def rus_meaning(entry):
    """Короткое русское значение: без перекрёстных ссылок, пометок {…} и нумерации."""
    parts = []
    for s in entry['sense']:
        for g in s['gloss']:
            if g['lang'] != 'rus':
                continue
            t = re.sub(r'\{[^}]*\}', '', g['text'])
            t = re.sub(r'\b\d+\)\s*', ';', t)
            t = re.sub(r'(?:^|(?<=[;\s]))[абвгд]\)\s+', ';', t)
            t = re.sub(r'\(\([^()]*\)[^()]*\)\s*', '', t)  # этимология ((англ.) …)
            for piece in t.split(';'):
                piece = piece.strip(' :,.')
                piece = re.sub(r'^\((ср|см|вежл\. см)\.\)\s*', '', piece)
                if not piece or JP_RE.search(piece) or len(piece) < 2:
                    continue
                if piece not in parts:
                    parts.append(piece)
    return '; '.join(parts[:4])


SKIP_KANA_TAGS = {'sk', 'ik', 'ok'}  # только для поиска, нестандартные, устаревшие


def load_readings_by_kanji(path):
    """Все чтения каждого написания по полному JMdict."""
    z = zipfile.ZipFile(path)
    data = json.loads(z.read(z.namelist()[0]))
    out = {}
    for w in data['words']:
        for k in w['kanji']:
            if 'sK' in k['tags']:
                continue
            for r in w['kana']:
                if set(r['tags']) & SKIP_KANA_TAGS:
                    continue
                if '*' in r['appliesToKanji'] or k['text'] in r['appliesToKanji']:
                    lst = out.setdefault(k['text'], [])
                    if r['text'] not in lst:
                        lst.append(r['text'])
    return out


def is_common(entry):
    return any(k['common'] for k in entry['kanji'] + entry['kana'])


def find_entry(forms, readings, by_kanji, by_kana):
    cands = []
    kanji_forms = [clean(f) for f in forms if KANJI_RE.search(f)]
    rd = {clean(r) for r in readings}
    for f in kanji_forms:
        for e in by_kanji.get(f, []):
            if any(k['text'] in rd for k in e['kana']):
                cands.append(e)
    if not cands and not kanji_forms:
        for r in rd:
            cands += by_kana.get(r, [])
    if not cands:
        return None
    cands.sort(key=lambda e: (not is_common(e), int(e['id'])))
    return cands[0]


def main(n5, n4, rus, eng):
    by_kanji, by_kana = load_rus(rus)
    readings_by_kanji = load_readings_by_kanji(eng)
    words, seen, stats = [], set(), {}
    for level, path in (('N5', n5), ('N4', n4)):
        st = stats.setdefault(level, {'total': 0, 'kanji': 0, 'ru': 0})
        for row in csv.DictReader(open(path, encoding='utf-8')):
            forms = split_forms(row['expression'])
            readings = split_forms(row['reading']) or [f for f in forms if not KANJI_RE.search(f)]
            # В списке N4 у части сурю-глаголов чтение записано с する (承知 → しょうちする),
            # а написание без него. Спрашиваем то, что написано; вариант с する тоже принимаем.
            if not any(f.endswith('する') for f in forms):
                fixed = []
                for r in readings:
                    if r.endswith('する') and len(r) > 2:
                        fixed += [r[:-2], r]
                    else:
                        fixed.append(r)
                readings = list(dict.fromkeys(fixed))
            key = (row['expression'], row['reading'])
            if key in seen:
                continue
            seen.add(key)
            entry = find_entry(forms, readings, by_kanji, by_kana)
            ru = rus_meaning(entry) if entry else ''
            has_kanji = any(KANJI_RE.search(f) for f in forms)
            own = {clean(r) for r in readings}
            alt = []
            for f in forms:
                for r in readings_by_kanji.get(clean(f), []):
                    if r not in own and r not in alt:
                        alt.append(r)
            words.append({
                'id': f"{level.lower()}-{row['guid']}",
                'forms': forms,
                'readings': readings,
                'meaningEn': row['meaning'].strip(),
                'meaningRu': ru,
                'level': level,
                'hasKanji': has_kanji,
                **({'altReadings': alt} if alt else {}),
            })
            st['total'] += 1
            st['kanji'] += has_kanji
            st['ru'] += bool(ru)
            st['alt'] = st.get('alt', 0) + bool(alt and has_kanji)
    json.dump(words, open('src/data/words.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print(json.dumps(stats, ensure_ascii=False))


if __name__ == '__main__':
    main(*sys.argv[1:5])
