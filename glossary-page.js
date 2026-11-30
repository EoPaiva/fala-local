import {CATEGORIES, addGlossaryEntry, glossarySearch, loadGlossary, onGlossaryChange,
  regionLabel, removeGlossaryEntry} from './glossary.js';
import {DICTIONARY_HEADWORDS, dictionarySearch} from './dictionary.js';

const get = id => document.getElementById(id);
const list = get('entries');
const form = get('entry-form');
const query = get('query');
const category = get('category');
const notice = get('entry-status');
const count = get('results-status');
const more = get('more');
const regionButtons = [...document.querySelectorAll('[data-region]')];
let entries = [];
let region = '';
const pageSize = 32;
let visible = pageSize;
let rendering = 0;

for (const [key, label] of Object.entries(CATEGORIES)) {
  category.add(new Option(label, key));
  get('entry-category').add(new Option(label, key));
}

function termRow(entry) {
  const row = document.createElement('li');
  const heading = document.createElement('h2');
  heading.textContent = entry.term;
  const detail = document.createElement('small');
  detail.textContent = [entry.category === 'dictionary' ? 'Dicionário ortográfico VERO' : CATEGORIES[entry.category], regionLabel(entry.region),
    entry.personal ? 'Pessoal' : ''].filter(Boolean).join(' · ');
  row.append(heading, detail);
  if (entry.description) {
    const description = document.createElement('p');
    description.textContent = entry.description;
    row.append(description);
  }
  if (entry.aliases?.length) {
    const variants = document.createElement('small');
    variants.textContent = 'Também encontra por ' + entry.aliases.join(', ');
    row.append(variants);
  }
  if (entry.personal) {
    const remove = document.createElement('button');
    remove.className = 'text';
    remove.type = 'button';
    remove.textContent = 'Remover termo pessoal';
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        await removeGlossaryEntry(entry.id);
        await refresh();
        notice.textContent = 'Termo pessoal removido.';
      } catch {
        notice.textContent = 'Não foi possível remover o termo.';
        remove.disabled = false;
      }
    });
    row.append(remove);
  }
  return row;
}

async function render() {
  const version = ++rendering;
  const dictionary = category.value === 'dictionary';
  for (const button of regionButtons) button.disabled = dictionary;
  if (dictionary && query.value.trim().length < 2) {
    list.replaceChildren();
    more.hidden = true;
    count.textContent = 'Digite pelo menos duas letras para consultar o dicionário offline de ' +
      DICTIONARY_HEADWORDS.toLocaleString('pt-BR') + ' entradas de origem.';
    return;
  }
  let results;
  try {
    results = dictionary ? await dictionarySearch(query.value) :
      glossarySearch(entries, {query: query.value, category: category.value, region});
  } catch {
    if (version === rendering) {
      list.replaceChildren();
      more.hidden = true;
      count.textContent = 'Não foi possível abrir o dicionário local.';
    }
    return;
  }
  if (version !== rendering) return;
  list.replaceChildren(...results.slice(0, visible).map(termRow));
  count.textContent = results.length === 0 ? 'Nenhum termo encontrado.' :
    `Mostrando ${Math.min(results.length, visible)} de ${results.length} ${results.length === 1 ? 'termo' : 'termos'}`;
  more.hidden = results.length <= visible;
}

async function refresh() {
  try {
    entries = await loadGlossary();
    await render();
  } catch {
    count.textContent = 'Não foi possível abrir o glossário.';
  }
}

function resetResults() { visible = pageSize; render(); }
query.addEventListener('input', resetResults);
category.addEventListener('change', resetResults);
for (const button of regionButtons) {
  button.addEventListener('click', () => {
    region = button.dataset.region;
    for (const item of regionButtons) item.setAttribute('aria-pressed', String(item === button));
    resetResults();
  });
}
more.addEventListener('click', () => {
  visible += pageSize;
  render();
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await addGlossaryEntry(values);
    form.reset();
    region = '';
    for (const item of regionButtons) item.setAttribute('aria-pressed', String(!item.dataset.region));
    category.value = '';
    query.value = values.term.trim();
    await refresh();
    notice.textContent = 'Termo salvo neste computador.';
  } catch (error) {
    notice.textContent = error.message || 'Não foi possível salvar o termo.';
  } finally {
    button.disabled = false;
  }
});
onGlossaryChange(refresh);
await refresh();
