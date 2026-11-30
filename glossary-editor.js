import {CATEGORIES, glossarySearch, loadGlossary, onGlossaryChange} from './glossary.js';
import {dictionarySearch} from './dictionary.js';

export function connectGlossaryEditor({textarea, container}) {
  const box = document.createElement('details');
  const heading = document.createElement('summary');
  heading.textContent = 'Consultar glossário';
  const label = document.createElement('label');
  label.textContent = 'Buscar nome, sigla ou gíria';
  const field = document.createElement('input');
  field.type = 'search';
  field.maxLength = 80;
  field.autocomplete = 'off';
  field.dataset.glossarySearch = '';
  label.append(field);
  const list = document.createElement('ul');
  list.className = 'glossary-inline-results';
  const status = document.createElement('p');
  status.className = 'status';
  status.setAttribute('aria-live', 'polite');
  const selectedText = document.createElement('button');
  selectedText.type = 'button';
  selectedText.className = 'text';
  selectedText.textContent = 'Buscar seleção';
  box.append(heading, label, selectedText, status, list);
  container.classList.add('glossary-inline');
  container.append(box);
  let entries;
  let rendering = 0;

  async function display() {
    const version = ++rendering;
    list.replaceChildren();
    if (!field.value.trim()) {
      status.textContent = '';
      return;
    }
    let results = glossarySearch(entries || [], {query: field.value}).slice(0, 6);
    if (!results.length && field.value.trim().length >= 2) {
      results = await dictionarySearch(field.value, 6).catch(() => []);
      if (version !== rendering) return;
    }
    status.textContent = results.length ? '' : 'Nenhum termo encontrado.';
    for (const entry of results) {
      const row = document.createElement('li');
      const info = document.createElement('span');
      const term = document.createElement('strong');
      term.textContent = entry.term;
      const context = document.createElement('small');
      context.textContent = entry.description ||
        (entry.category === 'dictionary' ? 'Dicionário ortográfico VERO' : CATEGORIES[entry.category]);
      info.append(term, context);
      const insert = document.createElement('button');
      insert.type = 'button';
      insert.className = 'secondary';
      insert.textContent = 'Inserir';
      insert.setAttribute('aria-label', 'Inserir ' + entry.term);
      insert.addEventListener('click', () => {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const before = textarea.value[start - 1];
        const after = textarea.value[end];
        const spaceBefore = before && /[\p{L}\p{N}]/u.test(before) ? ' ' : '';
        const spaceAfter = after && /[\p{L}\p{N}]/u.test(after) ? ' ' : '';
        textarea.setRangeText(spaceBefore + entry.term + spaceAfter, start, end, 'end');
        textarea.dispatchEvent(new Event('input', {bubbles: true}));
        textarea.focus();
      });
      row.append(info, insert);
      list.append(row);
    }
  }

  async function refresh() {
    try {
      entries = await loadGlossary();
      display();
    } catch {
      status.textContent = 'Não foi possível abrir o glossário.';
    }
  }

  box.addEventListener('toggle', () => { if (box.open && !entries) refresh(); });
  onGlossaryChange(() => { if (entries) refresh(); });
  field.addEventListener('input', () => { if (entries) display(); else refresh(); });
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter') event.preventDefault();
  });
  selectedText.addEventListener('click', () => {
    const search = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd).trim();
    if (!search) {
      status.textContent = 'Selecione uma palavra ou expressão no texto.';
      textarea.focus();
      return;
    }
    field.value = search.slice(0, field.maxLength);
    if (entries) display();
    else refresh();
  });

  return {
    reset() {
      box.open = false;
      field.value = '';
      display();
    }
  };
}
