import {getSession, listSessions, readAudioTracks, removeSession, updateSession, asWav, SAMPLE_RATE} from './db.js';
import {correctName} from './timeline.js';
import {setupTextReview} from './text-review.js';
import {comparisonLabel} from './comparison.js';
import {renderSpeakerStats} from './participants.js';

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
const date = new Intl.DateTimeFormat('pt-BR', {dateStyle: 'long'});
const time = new Intl.DateTimeFormat('pt-BR', {timeStyle: 'short'});
let session;
let tracks;
let audioUrl;
let selected;
let clockRows = [];
let comparing = false;

const textReview = setupTextReview({
  sessionId,
  getTracks: () => tracks,
  pauseMeetingAudio: () => audio.pause(),
  refreshTranscript: (record, segmentId, mode) => {
    session = record;
    renderTranscript();
    if (mode) clockRows.find(item => item.id === segmentId)?.row.querySelector(`[data-text-review="${mode}"]`)?.focus();
  }
});

function format(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return parts.slice(parts[0] ? 0 : 1).map(part => String(part).padStart(2, '0')).join(':');
}

function renderList(sessions) {
  get('sessions').replaceChildren(...sessions.map(item => {
    const link = document.createElement('a');
    link.href = 'review.html#' + item.id;
    if (item.id === sessionId) link.setAttribute('aria-current', 'page');
    const label = document.createElement('strong');
    label.textContent = date.format(item.createdAt);
    const length = document.createElement('span');
    length.textContent = time.format(item.createdAt) + ' · ' + format(item.samples / SAMPLE_RATE);
    link.append(label, length);
    return link;
  }));
}

function renderTranscript() {
  renderSpeakerStats(get('participants-stats'), session);
  get('open-ai').hidden = !session.segments.length;
  get('open-ai').href = 'ai.html#' + encodeURIComponent(sessionId);
  const fragment = document.createDocumentFragment();
  clockRows = session.segments.map(segment => {
    const row = document.createElement('article');
    row.className = 'utterance';
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'jump';
    jump.textContent = format(segment.start);
    jump.setAttribute('aria-label', 'Ouvir a partir de ' + format(segment.start));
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
    speaker.setAttribute('aria-label', 'Corrigir nome em ' + format(segment.start) + ': ' + speaker.textContent);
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
    actions.append(
      textReview.button(segment, 'edit', 'Editar texto', format(segment.start)),
      textReview.button(segment, 'turbo', segment.turboComparison ? 'Ver comparação' : 'Reprocessar com Turbo', format(segment.start))
    );
    content.append(speaker, text, actions);
    row.append(jump, content);
    fragment.append(row);
    row.classList.toggle('playing', audio.currentTime > 0 && audio.currentTime >= segment.start && audio.currentTime < segment.end);
    return {id: segment.id, start: segment.start, end: segment.end, row};
  });
  get('transcript').replaceChildren(fragment);
  const pending = textReview.pending(session.segments).length;
  queueControls.hidden = !pending && !comparing && !queueStatus.textContent;
  queueNext.hidden = comparing || !pending;
  queueNext.textContent = pending === 1 ? 'Comparar próximo trecho' : `Comparar próximos ${Math.min(3, pending)} trechos`;
}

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
  for (const span of [...session.timeline, ...session.microphone]) {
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
      if (data.type === 'done') finish(resolve, data.segments);
      if (data.type === 'error') finish(reject, new Error(data.message));
    };
    worker.postMessage({...tracks, timeline: session.timeline, microphone: session.microphone});
  });
}

function showResult() {
  status.textContent = session.note ||
    (session.segments.length ? '' : 'A transcrição não encontrou fala neste áudio.');
  renderTranscript();
}

async function transcribe() {
  retry.hidden = true;
  remove.disabled = true;
  progress.hidden = false;
  progress.value = 0;
  try {
    await navigator.locks.request('transcribe:' + sessionId, {ifAvailable: true}, async lock => {
      if (!lock) throw new Error('Esta reunião já está sendo transcrita em outra aba.');
      session = await getSession(sessionId);
      if (session.status !== 'transcribed') {
        const segments = await runTranscription();
        session = await updateSession(sessionId, record => ({
          ...record, segments, transcriptionModel: 'turbo', status: 'transcribed'
        }));
      }
      showResult();
    });
  } catch (error) {
    status.textContent = error.message;
    retry.hidden = false;
  } finally {
    progress.hidden = true;
    remove.disabled = false;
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
window.addEventListener('pagehide', () => { if (audioUrl) URL.revokeObjectURL(audioUrl); });

function loadAudio(pcm) {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(asWav(pcm));
  audio.src = audioUrl;
}

async function showPage() {
  const sessions = await listSessions();
  renderList(sessions);
  if (sessionId === 'microfone') {
    get('heading').textContent = 'Autorizar microfone';
    get('subtitle').textContent = 'A voz do microfone entra na gravação enquanto o Meet mostra que ele está ligado.';
    get('mic-setup').hidden = false;
    return;
  }
  session = sessions.find(item => item.id === sessionId);
  if (!sessionId) {
    get('subtitle').textContent = sessions.length
      ? 'Escolha uma reunião para ouvir o áudio e revisar a transcrição.'
      : 'As gravações feitas pela extensão aparecem aqui.';
    return;
  }
  if (!session) {
    status.textContent = 'Reunião não encontrada.';
    return;
  }
  get('heading').textContent = 'Reunião de ' + date.format(session.createdAt);
  get('subtitle').textContent = time.format(session.createdAt) + ' · ' + format(session.samples / SAMPLE_RATE) + ' de áudio';
  if (session.status === 'recording') {
    const live = await chrome.runtime.sendMessage({target: 'background', type: 'status'});
    if (live?.id === sessionId) {
      status.textContent = 'Esta reunião ainda está sendo gravada.';
      return;
    }
    session = await updateSession(sessionId, record => record.status === 'recording'
      ? {...record, status: 'ready', note: 'Gravação interrompida. O áudio salvo foi recuperado.'} : record);
  }
  remove.hidden = false;
  tracks = await readAudioTracks(sessionId);
  if (!tracks.pcm.size) {
    status.textContent = session.note || 'Nenhum áudio foi salvo.';
    if (session.status === 'transcribed') renderTranscript();
    return;
  }
  loadAudio(tracks.pcm);
  get('track-picker').hidden = !tracks.remotePcm?.size || !tracks.localPcm?.size;
  get('player').hidden = false;
  if (session.status === 'transcribed') showResult();
  else await transcribe();
}

showPage().catch(error => { status.textContent = error.message || 'Não foi possível abrir a reunião.'; });
