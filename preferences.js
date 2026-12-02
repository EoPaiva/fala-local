const STORAGE_KEY = 'meetingPreferences';

export const TRANSCRIPTION_LANGUAGES = Object.freeze({
  pt: 'Português (Brasil)', en: 'Inglês', es: 'Espanhol', fr: 'Francês', it: 'Italiano', de: 'Alemão'
});

export const DEFAULT_PREFERENCES = Object.freeze({
  displayName: '',
  defaultSpace: '',
  spaces: Object.freeze([]),
  askBeforeTranscription: false,
  notifyParticipants: false,
  saveMeetingChat: false,
  timestampFormat: 'elapsed',
  highlightColor: '#f8d866',
  highlightTerms: Object.freeze([]),
  highlightNotifications: false,
  titleFormat: 'title',
  dateFormat: 'dd-mm-yyyy',
  openAfterMeeting: true,
  transcriptionLanguage: 'pt',
  interfaceLanguage: 'pt-BR',
  autoDetectLanguage: false,
  instantPreview: true
});

const fields = {
  timestampFormat: ['elapsed', 'clock'],
  titleFormat: ['title', 'title-date', 'date-title'],
  dateFormat: ['dd-mm-yyyy', 'yyyy-mm-dd', 'dd/mm/yyyy'],
  transcriptionLanguage: Object.keys(TRANSCRIPTION_LANGUAGES)
};

function clean(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function normalizeSpaces(value) {
  if (!Array.isArray(value)) return [];
  const spaces = new Map();
  for (const space of value) {
    const id = clean(space?.id, 80);
    const name = clean(space?.name, 80);
    if (id && name && !spaces.has(id)) spaces.set(id, {id, name});
  }
  return [...spaces.values()];
}

function normalizeTerms(value) {
  if (!Array.isArray(value)) return [];
  const terms = new Map();
  for (const item of value) {
    const term = clean(item, 120);
    const key = term.toLocaleLowerCase('pt-BR');
    if (key && !terms.has(key)) terms.set(key, term);
    if (terms.size >= 80) break;
  }
  return [...terms.values()];
}

function normalizePreferences(value = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const prefs = {...DEFAULT_PREFERENCES};
  for (const [key, choices] of Object.entries(fields)) {
    if (choices.includes(source[key])) prefs[key] = source[key];
  }
  for (const key of Object.keys(prefs)) {
    if (typeof prefs[key] === 'boolean' && typeof source[key] === 'boolean') prefs[key] = source[key];
  }
  prefs.displayName = clean(source.displayName, 120);
  prefs.spaces = normalizeSpaces(source.spaces);
  if (prefs.spaces.some(space => space.id === source.defaultSpace)) prefs.defaultSpace = source.defaultSpace;
  prefs.highlightTerms = normalizeTerms(source.highlightTerms);
  if (typeof source.highlightColor === 'string' && /^#[a-f0-9]{6}$/i.test(source.highlightColor)) {
    prefs.highlightColor = source.highlightColor.toLowerCase();
  }
  return prefs;
}

export async function getPreferences() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return normalizePreferences(stored[STORAGE_KEY]);
}

export async function savePreferences(patch) {
  const preferences = normalizePreferences({...await getPreferences(), ...patch});
  await chrome.storage.local.set({[STORAGE_KEY]: preferences});
  return preferences;
}

const dateParts = new Intl.DateTimeFormat('pt-BR', {year: 'numeric', month: '2-digit', day: '2-digit'});
const clock = new Intl.DateTimeFormat('pt-BR', {timeStyle: 'medium'});

export function meetingDate(value, prefs = DEFAULT_PREFERENCES) {
  if (typeof value !== 'number' && typeof value !== 'string' && !(value instanceof Date)) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(dateParts.formatToParts(date).map(({type, value}) => [type, value]));
  if (prefs.dateFormat === 'yyyy-mm-dd') return [parts.year, parts.month, parts.day].join('-');
  return [parts.day, parts.month, parts.year].join(prefs.dateFormat === 'dd/mm/yyyy' ? '/' : '-');
}

export function meetingTitle(session, prefs = DEFAULT_PREFERENCES) {
  const title = clean(session?.title, 160);
  const date = meetingDate(session?.createdAt, prefs);
  if (date && prefs.titleFormat === 'title-date') return `${title || 'Reunião'} · ${date}`;
  if (date && prefs.titleFormat === 'date-title') return `${date} · ${title || 'Reunião'}`;
  return title || (date ? `Reunião de ${date}` : 'Reunião');
}

export function formatMeetingTimestamp(session, seconds, prefs = DEFAULT_PREFERENCES) {
  const elapsed = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const start = session?.createdAt;
  if (prefs.timestampFormat === 'clock' && (typeof start === 'number' || typeof start === 'string' || start instanceof Date)) {
    const time = new Date(new Date(start).getTime() + elapsed * 1000);
    if (Number.isFinite(time.getTime())) return clock.format(time);
  }
  const parts = [Math.floor(elapsed / 3600), Math.floor(elapsed / 60) % 60, elapsed % 60];
  return parts.slice(parts[0] ? 0 : 1).map(part => String(part).padStart(2, '0')).join(':');
}
