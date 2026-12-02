import {getSession, listSessions, readAudioTracks, removeSession, updateSession, asWav, SAMPLE_RATE} from './db.js';
import {correctName} from './timeline.js';
import {setupTextReview} from './text-review.js';
import {comparisonLabel} from './comparison.js';
import {renderSpeakerStats} from './participants.js';
import {getPreferences, meetingTitle, meetingDate, formatMeetingTimestamp, TRANSCRIPTION_LANGUAGES} from './preferences.js';
import {makeHighlightMatcher, highlightMode, readMeetingChat, renderPlainTranscript, safeTranscriptFilename} from './review-tools.js';
import {setupMeetingMailReview} from './mail-review.js';

const get = id => document.getElementById(id);
const sessionId = location.hash.slice(1);
const status = get('status');
const audio = get('audio');
const progress = get('progress');
const retry = get('retry');
const remove = get('remove');
const dialog = get('name-dialog');
const nameField = get('speaker-name');
const groupField = get('rename-group');
const queueControls = get('compare-queue');
const queueNext = get('compare-next');
const queueCancel = get('cancel-compare');
const queueStatus = get('compare-queue-status');
const time = new Intl.DateTimeFormat('pt-BR', {timeStyle: 'short'});
const filter = get('space-filter');
let preferences;
let librarySessions = [];
let showNotice;
let backgroundPoll;
const seenAutomatic = new Set();
let session;
let tracks;
let audioUrl;
let selected;
let clockRows = [];
let comparing = false;

const textReview = setupTextReview({
  sessionId,
  getTracks: () => tracks,
  getLanguage: () => session?.language || 'pt',
  pauseMeetingAudio: () => audio.pause(),
  refreshTranscript: (record, segmentId, mode) => {
    session = record;
    renderTranscript();
    if (mode) clockRows.find(item => item.id === segmentId)?.row.querySelector(`[data-text-review="${mode}"]`)?.focus();
  }
});

function format(seconds) {
  const s = Math.max(0, Math.floor(seconds) || 0);
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return parts.slice(parts[0] ? 0 : 1).map(part => String(part).padStart(2, '0')).join(':');
}

const stamp = seconds => formatMeetingTimestamp(session, seconds, preferences);

function renderMeetingLink(item) {
  const link = document.createElement('a');
  const url = new URL(location.href);
  url.hash = item.id;
  link.href = url.href;
  if (item.id === sessionId) link.setAttribute('aria-current', 'page');
  const label = document.createElement('strong');
  label.textContent = meetingTitle(item, preferences);
  const length = document.createElement('span');
  length.textContent = time.format(item.createdAt) + ' · ' + format(item.samples / SAMPLE_RATE);
  link.append(label, length);
  return link;
}

function renderList() {
  const spaces = new Map(preferences.spaces.map(({id, name}) => [id, {name, items: []}]));
  const unassigned = {name: 'Sem espaço', items: []};
  spaces.set('', unassigned);
  const requested = new URLSearchParams(location.search).get('space');
  const key = spaces.has(requested) ? requested : null;
  filter.replaceChildren(new Option('Todos os espaços', '.all'),
    ...[...spaces].map(([id, group]) => new Option(group.name, id)));
  filter.value = key ?? '.all';
  filter.closest('label').hidden = preferences.spaces.length === 0;
  for (const item of librarySessions) (spaces.get(item.spaceId) || unassigned).items.push(item);
  const groups = key !== null ? [spaces.get(key)] : [...spaces.values()].filter(group => group.items.length);
  const nav = get('sessions');
  if (!preferences.spaces.length || key !== null) {
    nav.replaceChildren(...groups.flatMap(group => group.items.map(renderMeetingLink)));
  } else {
    nav.replaceChildren(...groups.map(group => {
      const section = document.createElement('section');
      section.className = 'meeting-library-group';
      const heading = document.createElement('h3');
      heading.textContent = group.name;
      section.append(heading, ...group.items.map(renderMeetingLink));
      return section;
    }));
  }
  get('sessions-empty').hidden = key === null || groups[0].items.length > 0;
}

filter.addEventListener('change', () => {
  const url = new URL(location.href);
  if (filter.value === '.all') url.searchParams.delete('space');
  else url.searchParams.set('space', filter.value);
  history.replaceState(null, '', url);
  renderList();
  filter.focus();
});

function renderMeetingDetails() {
  get('heading').textContent = meetingTitle(session, preferences);
  get('subtitle').textContent = `${meetingDate(session.createdAt, preferences)} · ${time.format(session.createdAt)} · ${format(session.samples / SAMPLE_RATE)} de áudio`;
  const language = get('meeting-language');
  const code = Object.hasOwn(TRANSCRIPTION_LANGUAGES, session.language) ? session.language : 'pt';
  language.textContent = 'Idioma da transcrição · ' + TRANSCRIPTION_LANGUAGES[code];
  language.hidden = false;
  get('meeting-title').value = session.title || '';
  const spaces = get('meeting-space');
  spaces.replaceChildren(new Option('Sem espaço', ''),
    ...preferences.spaces.map(({id, name}) => new Option(name, id)));
  spaces.value = preferences.spaces.some(space => space.id === session.spaceId) ? session.spaceId : '';
  get('meeting-details').hidden = false;
}

get('meeting-meta').addEventListener('submit', async event => {
  event.preventDefault();
  if (!session) return;
  const title = get('meeting-title').value.trim().slice(0, 160);
  const spaceId = get('meeting-space').value;
  const save = get('save-meeting-meta');
  const note = get('meeting-meta-status');
  save.disabled = true;
  try {
    session = await updateSession(sessionId, record => ({...record, title, spaceId}));
    const index = librarySessions.findIndex(record => record.id === sessionId);
    if (index !== -1) librarySessions[index] = session;
    renderMeetingDetails();
    renderList();
    note.textContent = 'Dados salvos neste computador.';
  } catch {
    note.textContent = 'Não foi possível salvar os dados da reunião.';
  } finally {
    save.disabled = false;
  }
});

function renderChatAndExport() {
  const messages = readMeetingChat(session);
  get('meeting-chat').hidden = !messages.length;
  get('meeting-chat-count').textContent = String(messages.length);
  get('meeting-chat-list').replaceChildren(...messages.map(message => {
    const item = document.createElement('li');
    const timestamp = document.createElement('time');
    timestamp.textContent = stamp(message.at);
    const name = document.createElement('strong');
    name.textContent = message.name || 'Participante';
    const value = document.createElement('p');
    value.textContent = message.text;
    item.append(timestamp, name, value);
    return item;
  }));
  get('meeting-export').hidden = !session.segments?.some(segment => segment.text?.trim()) && !messages.length;
  get('share-transcript').hidden = typeof navigator.share !== 'function';
}

function plainTranscript() {
  return renderPlainTranscript({session, title: meetingTitle(session, preferences), timestamp: stamp});
}

get('copy-transcript').addEventListener('click', async () => {
  const note = get('meeting-export-status');
  try {
    await navigator.clipboard.writeText(plainTranscript());
    note.textContent = 'Texto copiado.';
  } catch {
    note.textContent = 'Não foi possível copiar. Você pode baixar o arquivo TXT.';
  }
});

get('download-transcript').addEventListener('click', () => {
  const note = get('meeting-export-status');
  const text = plainTranscript();
  if (!text) return;
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], {type: 'text/plain;charset=utf-8'}));
  link.href = url;
  link.download = safeTranscriptFilename(meetingTitle(session, preferences));
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  note.textContent = 'Download iniciado.';
});

get('share-transcript').addEventListener('click', async () => {
  const note = get('meeting-export-status');
  try {
    await navigator.share({title: meetingTitle(session, preferences), text: plainTranscript()});
    note.textContent = 'Compartilhamento aberto.';
  } catch (error) {
    if (error?.name !== 'AbortError') note.textContent = 'Você também pode copiar o texto ou baixar o arquivo TXT.';
  }
});

async function toggleHighlight(segmentId) {
  const matches = makeHighlightMatcher(preferences.highlightTerms);
  try {
    session = await updateSession(sessionId, record => ({...record,
      segments: record.segments.map(segment => segment.id === segmentId
        ? {...segment, highlighted: !highlightMode(segment, matches)} : segment)}));
    renderTranscript();
    clockRows.find(row => row.id === segmentId)?.row.querySelector('.meeting-highlight')?.focus();
  } catch {
    get('highlight-notice').textContent = 'Não foi possível salvar o destaque.';
  }
}

function notifyHighlights(count) {
  if (!count || !preferences.highlightNotifications) return;
  clearTimeout(showNotice);
  const notice = get('highlight-notice');
  notice.textContent = count === 1 ? 'Um trecho recebeu destaque automático.' : `${count} trechos receberam destaque automático.`;
  showNotice = setTimeout(() => { notice.textContent = ''; }, 5000);
}

function renderTranscript() {
  renderSpeakerStats(get('participants-stats'), session);
  renderChatAndExport();
  if (session?.status === 'transcribed') setupMeetingMailReview(get('meeting-mail-review'), sessionId).catch(() => {});
  get('open-ai').hidden = !session.segments.length;
  get('open-ai').href = 'ai.html#' + encodeURIComponent(sessionId);
  const fragment = document.createDocumentFragment();
  const matches = makeHighlightMatcher(preferences.highlightTerms);
  let automaticCount = 0;
  get('transcript').style.setProperty('--meeting-highlight-color', preferences.highlightColor);
  clockRows = session.segments.map(segment => {
    const row = document.createElement('article');
    row.className = 'utterance';
    const highlight = highlightMode(segment, matches);
    if (highlight) row.dataset.highlight = highlight;
    if (highlight === 'automatic' && !seenAutomatic.has(segment.id)) {
      seenAutomatic.add(segment.id);
      automaticCount++;
    }
    const timestamp = stamp(segment.start);
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'jump';
    jump.textContent = timestamp;
    jump.setAttribute('aria-label', 'Ouvir a partir de ' + timestamp);
    jump.addEventListener('click', async () => {
      audio.currentTime = segment.start;
      try { await audio.play(); }
      catch { status.textContent = 'Use o controle de áudio para iniciar a reprodução.'; }
    });
    const content = document.createElement('div');
    const speaker = document.createElement('button');
    speaker.type = 'button';
    speaker.className = 'speaker' + (segment.name ? '' : ' unknown');
    speaker.textContent = segment.name || 'A identificar';
    speaker.title = 'Corrigir nome';
    speaker.setAttribute('aria-label', 'Corrigir nome em ' + timestamp + ' · ' + speaker.textContent);
    speaker.addEventListener('click', () => openName(segment));
    const text = document.createElement('p');
    text.textContent = segment.text;
    const actions = document.createElement('div');
    actions.className = 'utterance-actions';
    if (segment.turboComparison) {
      const comparison = document.createElement('span');
      comparison.className = 'comparison-chip';
      comparison.dataset.comparison = segment.turboComparison.differs ? 'diverged' : 'matched';
      comparison.textContent = comparisonLabel(segment.turboComparison);
      actions.append(comparison);
    }
    if (highlight === 'automatic') {
      const badge = document.createElement('span');
      badge.className = 'meeting-highlight-badge';
      badge.textContent = 'Destaque automático';
      actions.append(badge);
    }
    const highlightButton = document.createElement('button');
    highlightButton.type = 'button';
    highlightButton.className = 'text meeting-highlight';
    highlightButton.textContent = 'Destacar trecho';
    highlightButton.setAttribute('aria-pressed', String(Boolean(highlight)));
    highlightButton.addEventListener('click', () => toggleHighlight(segment.id));
    actions.append(highlightButton,
      textReview.button(segment, 'edit', 'Editar texto', timestamp),
      textReview.button(segment, 'turbo', segment.turboComparison ? 'Ver comparação' : 'Reprocessar com Turbo', timestamp));
    content.append(speaker, text, actions);
    row.append(jump, content);
    fragment.append(row);
    row.classList.toggle('playing', audio.currentTime > 0 && audio.currentTime >= segment.start && audio.currentTime < segment.end);
    return {id: segment.id, start: segment.start, end: segment.end, row};
  });
  get('transcript').replaceChildren(fragment);
  notifyHighlights(automaticCount);
  const pending = textReview.pending(session.segments).length;
  queueControls.hidden = !pending && !comparing && !queueStatus.textContent;
  queueNext.hidden = comparing || !pending;
  queueNext.textContent = pending === 1 ? 'Comparar próximo trecho' : `Comparar próximos ${Math.min(3, pending)} trechos`;
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && !sender.tab && message?.target === 'review' &&
      message.type === 'meeting-mail-ready' && message.id === sessionId) {
    setupMeetingMailReview(get('meeting-mail-review'), sessionId).catch(() => {});
  }
});

queueNext.addEventListener('click', () => {
  if (!session?.segments) return;
  textReview.compareNext(session.segments, ({active, message}) => {
    const changed = comparing !== active;
    comparing = active;
    queueCancel.hidden = !active;
    queueStatus.textContent = message;
    remove.disabled = active;
    if (changed) {
      renderTranscript();
      if (active) queueCancel.focus();
      else if (!queueNext.hidden) queueNext.focus();
    }
  });
});
queueCancel.addEventListener('click', () => textReview.cancelBatch());

function openName(segment) {
  selected = segment;
  nameField.value = segment.name;
  groupField.checked = false;
  get('group-option').hidden = !segment.speakerId || !session.segments.some(
    other => other.id !== segment.id && other.speakerId === segment.speakerId);
  const names = new Set(session.segments.map(part => part.name).filter(Boolean));
  for (const span of [...(session.timeline || []), ...(session.microphone || [])]) {
    for (const speaker of span.speakers) if (speaker.name) names.add(speaker.name);
  }
  get('speakers').replaceChildren(...[...names].sort((a, b) => a.localeCompare(b)).map(name => new Option(name)));
  dialog.showModal();
  nameField.select();
}

function runTranscription() {
  return new Promise((resolve, reject) => {
    const worker = new Worker('transcribe.js', {type: 'module'});
    const finish = (settle, value) => { worker.terminate(); settle(value); };
    worker.onerror = () => finish(reject, new Error('Falha ao abrir o motor de transcrição. Confira se a pasta foi extraída inteira.'));
    worker.onmessage = ({data}) => {
      if (data.type === 'progress') {
        status.textContent = data.text;
        progress.value = data.value;
      }
      if (data.type === 'done') finish(resolve, data);
      if (data.type === 'error') finish(reject, new Error(data.message));
    };
    worker.postMessage({...tracks, timeline: session.timeline, microphone: session.microphone,
      selfName: session.selfName, language: session.language || 'pt'});
  });
}

function showResult() {
  clearTimeout(backgroundPoll);
  backgroundPoll = undefined;
  progress.hidden = true;
  retry.hidden = true;
  remove.disabled = false;
  status.textContent = session.note ||
    (session.segments.length ? '' : 'A transcrição não encontrou fala neste áudio.');
  renderTranscript();
}

function showBackgroundProgress() {
  status.textContent = 'O Turbo está transcrevendo neste computador. Esta página se atualiza quando o texto estiver pronto.';
  progress.hidden = false;
  progress.removeAttribute('value');
  retry.hidden = true;
  remove.disabled = true;
  backgroundPoll ??= setTimeout(refreshBackgroundTranscription, 2500);
}

const recorderStatus = id => chrome.runtime.sendMessage({target: 'background', type: 'status', id})
  .catch(() => undefined);

async function refreshBackgroundTranscription() {
  clearTimeout(backgroundPoll);
  backgroundPoll = undefined;
  try {
    let record = await getSession(sessionId);
    if (!record) return;
    session = record;
    if (record.status === 'transcribed') return showResult();
    if (record.status === 'transcribing') {
      const {held = [], pending = []} = await navigator.locks.query();
      const locked = [...held, ...pending].some(lock => lock.name === 'transcribe:' + sessionId);
      if (locked || (await recorderStatus(sessionId))?.finalizing) {
        showBackgroundProgress();
        return;
      }
      record = await getSession(sessionId) || record;
      session = record;
      if (record.status === 'transcribed') return showResult();
    }
    progress.hidden = true;
    remove.disabled = false;
    retry.hidden = !tracks?.pcm.size;
    status.textContent = record.transcriptionError || record.note || 'A transcrição pode ser retomada nesta página.';
  } catch {
    progress.hidden = true;
    remove.disabled = false;
    retry.hidden = !tracks?.pcm.size;
    status.textContent = 'Não foi possível verificar o andamento da transcrição.';
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.target === 'review' && message.type === 'transcript-ready' &&
      message.id === sessionId && session && tracks) refreshBackgroundTranscription();
});

async function transcribe() {
  retry.hidden = true;
  remove.disabled = true;
  progress.hidden = false;
  progress.value = 0;
  let waiting = false;
  try {
    await navigator.locks.request('transcribe:' + sessionId, {ifAvailable: true}, async lock => {
      if (!lock) {
        waiting = true;
        return;
      }
      session = await getSession(sessionId);
      if (!session) throw new Error('Reunião não encontrada.');
      if (session.status !== 'transcribed') {
        session = await updateSession(sessionId, record => ({...record, status: 'transcribing', transcriptionError: ''}));
        try {
          const {segments, model, backend} = await runTranscription();
          session = await updateSession(sessionId, record => ({
            ...record, segments, transcriptionModel: model, turboBackend: backend, status: 'transcribed', transcriptionError: ''
          }));
        } catch (error) {
          await updateSession(sessionId, record => ({...record, status: 'ready', transcriptionError: error.message})).catch(() => {});
          throw error;
        }
        chrome.runtime.sendMessage({target: 'background', type: 'review-transcribed', id: sessionId}).catch(() => {});
      }
      showResult();
    });
  } catch (error) {
    status.textContent = error.message;
    retry.hidden = false;
  } finally {
    if (waiting) showBackgroundProgress();
    else {
      progress.hidden = true;
      remove.disabled = false;
    }
  }
}

get('give-mic').addEventListener('click', async () => {
  get('give-mic').disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({audio: true, video: false});
    stream.getTracks().forEach(track => track.stop());
    status.textContent = 'Microfone autorizado. Volte à aba do Meet e abra a extensão.';
  } catch {
    status.textContent = 'O acesso ao microfone não foi concedido. Confira as permissões do Chrome.';
    get('give-mic').disabled = false;
  }
});
retry.addEventListener('click', transcribe);
get('cancel').addEventListener('click', () => dialog.close());
get('rename').addEventListener('submit', async event => {
  event.preventDefault();
  const segmentId = selected.id;
  const name = nameField.value.trim();
  const renameSpeaker = !get('group-option').hidden && groupField.checked;
  get('save').disabled = true;
  try {
    session = await updateSession(sessionId, record => ({
      ...record, segments: correctName(record.segments, segmentId, name, renameSpeaker)
    }));
    dialog.close();
    renderTranscript();
    clockRows.find((row, i) => session.segments[i].id === segmentId)?.row.querySelector('.speaker').focus();
  } catch {
    dialog.close();
    status.textContent = 'Não foi possível salvar o nome.';
  } finally {
    get('save').disabled = false;
  }
});
remove.addEventListener('click', async () => {
  if (!window.confirm('Excluir esta reunião, o áudio e a transcrição deste computador?')) return;
  try {
    await removeSession(sessionId);
    location.href = 'review.html';
  } catch {
    status.textContent = 'Não foi possível excluir esta reunião.';
  }
});
audio.addEventListener('timeupdate', () => {
  for (const {start, end, row} of clockRows) {
    row.classList.toggle('playing', audio.currentTime >= start && audio.currentTime < end);
  }
});
get('audio-track').addEventListener('change', async event => {
  const track = tracks?.[event.target.value];
  if (!track) return;
  const position = audio.currentTime;
  const playing = !audio.paused;
  loadAudio(track);
  audio.currentTime = position;
  if (playing) {
    try { await audio.play(); }
    catch { /* The player keeps the same position if the browser blocks playback. */ }
  }
});
window.addEventListener('hashchange', () => location.reload());
window.addEventListener('pagehide', () => {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  clearTimeout(backgroundPoll);
  clearTimeout(showNotice);
});

function loadAudio(pcm) {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(asWav(pcm));
  audio.src = audioUrl;
}

async function showPage() {
  [preferences, librarySessions] = await Promise.all([getPreferences(), listSessions()]);
  renderList();
  if (sessionId === 'microfone') {
    get('heading').textContent = 'Autorizar microfone';
    get('subtitle').textContent = 'A voz do microfone entra na gravação enquanto o Meet mostra que ele está ligado.';
    get('mic-setup').hidden = false;
    return;
  }
  session = librarySessions.find(item => item.id === sessionId);
  if (!sessionId) {
    get('subtitle').textContent = librarySessions.length
      ? 'Escolha uma reunião para ouvir o áudio e revisar a transcrição.'
      : 'As gravações feitas pela extensão aparecem aqui.';
    return;
  }
  if (!session) {
    status.textContent = 'Reunião não encontrada.';
    return;
  }
  renderMeetingDetails();
  renderChatAndExport();
  if (session.status === 'recording') {
    const live = await recorderStatus(sessionId);
    if (!live || live.error) {
      status.textContent = 'Não foi possível conferir se esta reunião ainda está sendo gravada. Recarregue a página para verificar.';
      return;
    }
    if (live?.id === sessionId) {
      status.textContent = 'Esta reunião ainda está sendo gravada.';
      return;
    }
    session = await updateSession(sessionId, record => record.status === 'recording'
      ? {...record, status: 'ready', note: 'Gravação interrompida. O áudio salvo foi recuperado.'} : record);
  }
  remove.hidden = false;
  tracks = await readAudioTracks(sessionId);
  session = await getSession(sessionId) || session;
  renderChatAndExport();
  if (!tracks.pcm.size) {
    status.textContent = session.note || 'Nenhum áudio foi salvo.';
    if (session.status === 'transcribed') renderTranscript();
    return;
  }
  loadAudio(tracks.pcm);
  get('track-picker').hidden = !tracks.remotePcm?.size || !tracks.localPcm?.size;
  get('player').hidden = false;
  if (session.status === 'transcribed') showResult();
  else if (session.status === 'transcribing') showBackgroundProgress();
  else if (session.transcriptionError) {
    status.textContent = session.transcriptionError;
    retry.hidden = false;
  }
  else await transcribe();
}

showPage().catch(error => { status.textContent = error.message || 'Não foi possível abrir a reunião.'; });
