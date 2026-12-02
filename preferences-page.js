import {getPreferences, savePreferences, meetingTitle, TRANSCRIPTION_LANGUAGES} from './preferences.js';

const get = id => document.getElementById(id);
const form = get('meeting-preferences');
const fields = get('meeting-fields');
const status = get('preferences-status');
const save = get('save-preferences');
const spaceList = get('space-list');
const defaultSpace = get('default-space');
const newSpace = get('new-space');
const control = name => form.elements.namedItem(name);
const textFields = ['displayName', 'timestampFormat', 'titleFormat', 'dateFormat', 'highlightColor', 'transcriptionLanguage'];
const checks = ['askBeforeTranscription', 'notifyParticipants', 'saveMeetingChat', 'openAfterMeeting',
  'highlightNotifications', 'autoDetectLanguage', 'instantPreview'];
let spaces = [];

function refreshSpaceChoices(selection = defaultSpace.value) {
  defaultSpace.replaceChildren(new Option('Sem espaço', ''), ...spaces.map(space => new Option(space.name, space.id)));
  defaultSpace.value = spaces.some(space => space.id === selection) ? selection : '';
}

function renderSpaces(selection) {
  refreshSpaceChoices(selection);
  spaceList.hidden = !spaces.length;
  spaceList.replaceChildren(...spaces.map(space => {
    const row = document.createElement('li');
    const name = document.createElement('input');
    const remove = document.createElement('button');
    name.maxLength = 80;
    name.required = true;
    name.value = space.name;
    name.setAttribute('aria-label', `Nome do espaço ${space.name}`);
    name.addEventListener('change', () => {
      space.name = name.value.trim();
      name.value = space.name;
      name.setAttribute('aria-label', `Nome do espaço ${space.name}`);
      remove.setAttribute('aria-label', `Remover espaço ${space.name}`);
      refreshSpaceChoices();
    });
    remove.type = 'button';
    remove.className = 'text';
    remove.textContent = 'Remover';
    remove.setAttribute('aria-label', `Remover espaço ${space.name}`);
    remove.addEventListener('click', () => {
      spaces = spaces.filter(item => item.id !== space.id);
      renderSpaces();
      newSpace.focus();
    });
    row.append(name, remove);
    return row;
  }));
}

function renderExample() {
  get('title-example').textContent = meetingTitle({title: 'Reunião de equipe', createdAt: Date.now()}, {
    titleFormat: control('titleFormat').value, dateFormat: control('dateFormat').value
  });
}

function busy(value) {
  fields.disabled = value;
  save.disabled = value;
}

function addSpace() {
  const name = newSpace.value.trim();
  if (!name) {
    newSpace.focus();
    return;
  }
  if (spaces.some(space => space.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) {
    status.textContent = 'Já existe um espaço com esse nome.';
    newSpace.focus();
    return;
  }
  const space = {id: crypto.randomUUID(), name};
  spaces.push(space);
  renderSpaces();
  newSpace.value = '';
  status.textContent = 'Espaço adicionado. Salve para aplicar.';
  newSpace.focus();
}

get('add-space').addEventListener('click', addSpace);
newSpace.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    addSpace();
  }
});
form.addEventListener('input', () => { status.textContent = ''; });
control('titleFormat').addEventListener('change', renderExample);
control('dateFormat').addEventListener('change', renderExample);

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (save.disabled) return;
  const names = spaces.map(space => space.name.toLocaleLowerCase('pt-BR'));
  if (new Set(names).size !== names.length) {
    status.textContent = 'Dê nomes diferentes aos espaços antes de salvar.';
    return;
  }
  const patch = Object.fromEntries(textFields.map(name => [name, control(name).value]));
  for (const name of checks) patch[name] = control(name).checked;
  patch.spaces = spaces;
  patch.defaultSpace = defaultSpace.value;
  patch.highlightTerms = control('highlightTerms').value.split(/\r?\n/);
  busy(true);
  try {
    const saved = await savePreferences(patch);
    spaces = saved.spaces;
    renderSpaces(saved.defaultSpace);
    control('displayName').value = saved.displayName;
    control('highlightTerms').value = saved.highlightTerms.join('\n');
    status.textContent = 'Preferências salvas neste computador.';
  } catch {
    status.textContent = 'Não foi possível salvar. Tente novamente.';
  } finally {
    busy(false);
  }
});

async function loadPreferences() {
  control('transcriptionLanguage').replaceChildren(...Object.entries(TRANSCRIPTION_LANGUAGES)
    .map(([code, label]) => new Option(label, code)));
  const prefs = await getPreferences();
  for (const name of textFields) control(name).value = prefs[name];
  for (const name of checks) control(name).checked = prefs[name];
  control('highlightTerms').value = prefs.highlightTerms.join('\n');
  spaces = prefs.spaces;
  renderSpaces(prefs.defaultSpace);
  renderExample();
  busy(false);
}

loadPreferences().catch(() => { status.textContent = 'Não foi possível carregar as preferências.'; });

const mail = get('meeting-mail-settings');
import('./mail-settings.js').then(({setupMailSettings}) => setupMailSettings(mail)).catch(() => {
  mail.textContent = 'As opções de e-mail estão indisponíveis.';
});
