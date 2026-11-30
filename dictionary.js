import {fold} from './glossary.js';

export const DICTIONARY_HEADWORDS = 312368;
let pending;

async function loadIndex() {
  pending ??= (async () => {
    const response = await fetch(new URL('./dictionary/pt_BR.dic', import.meta.url));
    if (!response.ok) throw new Error('O dicionário local está indisponível.');
    const source = await response.text();
    const index = new Map();
    const collator = new Intl.Collator('pt-BR');
    const unique = new Set();
    for (const line of source.split(/\r?\n/u).slice(1)) {
      const term = line.split(/(?<!\\)\/|\s/u, 1)[0]?.replaceAll('\\/', '/').normalize('NFC');
      if (!term || !/\p{L}/u.test(term) || unique.has(term)) continue;
      unique.add(term);
      const normalized = fold(term);
      const key = normalized.slice(0, 2);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push({term, normalized});
    }
    for (const words of index.values()) {
      words.sort((a, b) => collator.compare(a.normalized, b.normalized) || collator.compare(a.term, b.term));
    }
    return index;
  })().catch(error => {
    pending = undefined;
    throw error;
  });
  return pending;
}

export async function dictionarySearch(query, limit = 160) {
  const normalized = fold(query);
  if (normalized.length < 2) return [];
  const words = (await loadIndex()).get(normalized.slice(0, 2)) || [];
  const exact = [];
  const prefixed = [];
  for (const item of words) {
    if (item.normalized === normalized) exact.push(item.term);
    else if (item.normalized.startsWith(normalized) && prefixed.length < limit) prefixed.push(item.term);
  }
  return [...exact, ...prefixed].slice(0, limit).map(term => ({term, category: 'dictionary'}));
}
