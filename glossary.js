import {BUILTIN_GLOSSARY} from './glossary-data.js';

export const CATEGORIES = Object.freeze({
  nomes: 'Nomes e sobrenomes',
  siglas: 'Siglas',
  girias: 'Gírias e fala cotidiana',
  trabalho: 'Trabalho e reuniões',
  tecnologia: 'Tecnologia'
});
const storageKey = 'personalGlossary';
const lockName = 'fala-local:glossary';
const searchCollator = new Intl.Collator('pt-BR', {numeric: true});

export function fold(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function termKey(term, category) {
  return category + ':' + term.normalize('NFC').toLocaleLowerCase('pt-BR');
}

export function regionLabel(region) {
  return Array.isArray(region) ? region.join(' · ') : (region || '');
}

export function glossarySearch(entries, {query = '', category = '', region = ''} = {}) {
  const text = fold(query);
  const parts = text.split(' ').filter(Boolean);
  const scope = fold(region);
  const results = [];
  for (const entry of entries) {
    if (category && entry.category !== category) continue;
    const area = fold(regionLabel(entry.region));
    if (scope && !area.includes(scope)) continue;
    const term = fold(entry.term);
    const aliases = (entry.aliases || []).map(fold);
    const context = [term, ...aliases, fold(entry.description), area].join(' ');
    if (!parts.every(part => context.includes(part))) continue;
    const rank = !text ? 4 : term === text ? 0 : term.startsWith(text) ? 1 :
      aliases.includes(text) ? 2 : term.includes(text) || aliases.some(alias => alias.includes(text)) ? 3 : 4;
    results.push({entry, rank});
  }
  return results.sort((a, b) => a.rank - b.rank || searchCollator.compare(a.entry.term, b.entry.term))
    .map(result => result.entry);
}

export async function loadGlossary() {
  const stored = (await chrome.storage.local.get(storageKey))[storageKey];
  const personal = Array.isArray(stored) ? stored : [];
  return [...BUILTIN_GLOSSARY, ...personal];
}

export function onGlossaryChange(callback) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[storageKey]) callback();
  });
}

export function addGlossaryEntry({term, category, description}) {
  const name = term.trim().normalize('NFC');
  const detail = description.trim();
  if (name.length < 2 || name.length > 80 || detail.length > 160 || !Object.hasOwn(CATEGORIES, category)) {
    throw new Error('Informe um termo válido e uma categoria.');
  }
  return navigator.locks.request(lockName, async () => {
    const entries = await loadGlossary();
    const id = termKey(name, category);
    if (entries.some(entry => termKey(entry.term, entry.category) === id)) {
      throw new Error('Esse termo já existe nessa categoria.');
    }
    await chrome.storage.local.set({[storageKey]: [
      ...entries.filter(entry => entry.personal === true),
      {id, term: name, category, description: detail, personal: true}
    ]});
  });
}

export function removeGlossaryEntry(id) {
  return navigator.locks.request(lockName, async () => {
    const entries = await loadGlossary();
    await chrome.storage.local.set({[storageKey]:
      entries.filter(entry => entry.personal === true && entry.id !== id)
    });
  });
}
