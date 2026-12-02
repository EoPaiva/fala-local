import {AUDIO_BLOCK_SAMPLES, SAMPLE_RATE, saveSession, storeBlock, updateSession, removeSession} from './db.js';
import {createLiveTranscript} from './live-transcript.js';
import {createMeetingFinalizer} from './meeting-finalizer.js';
import {DEFAULT_PREFERENCES, TRANSCRIPTION_LANGUAGES} from './preferences.js';

const limit = 2 * 60 * 60 * SAMPLE_RATE;
const selfId = 'local:mic';
const micFreshMs = 1100;
let current;
let starting = false;
let idleTurbo;
let idleTimer;
const finalizer = createMeetingFinalizer(() => Boolean(current || starting || idleTurbo), id => {
  chrome.runtime.sendMessage({target: 'background', type: 'transcript-ready', id}).catch(() => {});
});

function prepareTurbo(instantPreview) {
  if (current || starting || finalizer.hasWork()) return;
  if (idleTurbo && (!idleTurbo.available() || idleTurbo.instantPreview !== instantPreview)) {
    idleTurbo.close();
    idleTurbo = undefined;
  }
  idleTurbo ??= createLiveTranscript({prime: true, instantPreview});
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTurbo?.close();
    idleTurbo = undefined;
    finalizer.resume();
  }, 60_000);
}

function useTurbo(state) {
  clearTimeout(idleTimer);
  const ready = idleTurbo?.available() ? idleTurbo : createLiveTranscript({instantPreview: state.preferences.instantPreview});
  idleTurbo = undefined;
  ready.setLanguage(state.language);
  return ready;
}

const clockMs = () => performance.timeOrigin + performance.now();

function notify(data) {
  return chrome.runtime.sendMessage({target: 'background', type: 'changed', ...data}).catch(() => {});
}

function status() {
  const state = current;
  return state ? {
    id: state.id, tabId: state.tabId, tabUrl: state.tabUrl, documentId: state.documentId, startedAt: state.startedAt,
    recording: true, stopping: Boolean(state.stopping), mic: Boolean(state.mic),
    live: state.live?.getStatus(),
    language: state.language, saveMeetingChat: state.preferences.saveMeetingChat,
    notifyParticipants: state.preferences.notifyParticipants, openAfterMeeting: state.preferences.openAfterMeeting,
    micState: state.mic && state.micReady && !state.stopping && state.clockZero !== undefined && state.capture.state === 'running' &&
      clockMs() - state.controls?.at < micFreshMs ? state.controls.micOn : null
  } : {};
}

function appendTimeline(state, from, to, speakers) {
  if (!speakers.length || to <= from) return;
  const previous = state.timeline.at(-1);
  const same = previous?.speakers.length === speakers.length &&
    speakers.every((speaker, i) => speaker.id === previous.speakers[i].id && speaker.name === previous.speakers[i].name);
  if (same && from - previous.end <= 0.06) previous.end = to;
  else state.timeline.push({start: from, end: to, speakers});
}

function updateControls(state, data, now) {
  if (state.controls && data.at < state.controls.at) return;
  const inCall = data.inCall === true;
  const micOn = inCall && typeof data.micOn === 'boolean' ? data.micOn : null;
  state.controls = {at: data.at, micOn, inCall};
  const time = state.capture.currentTime;
  state.remoteGate.gain.setValueAtTime(inCall ? 1 : 0, time);
  if (state.micGate) {
    const secondsLeft = (micFreshMs - Math.max(0, now - data.at)) / 1000;
    const open = state.micReady && state.capture.state === 'running' && micOn === true && secondsLeft > 0;
    state.micGate.gain.cancelScheduledValues(time);
    state.micGate.gain.setValueAtTime(open ? 1 : 0, time);
    if (open) state.micGate.gain.setValueAtTime(0, time + secondsLeft);
  }
  if (inCall) {
    clearTimeout(state.leaveTimer);
    state.leaveTimer = undefined;
  } else if (data.left === true) {
    stop(state.tabId).catch(() => {});
  } else {
    state.leaveTimer ??= setTimeout(() => stop(state.tabId).catch(() => {}), 800);
  }
}

function readSignals(state, data, sender) {
  if (sender.tab?.id !== state.tabId || sender.frameId !== 0 ||
      data.documentToken !== state.documentToken || sender.url?.split(/[?#]/)[0] !== state.tabUrl.split(/[?#]/)[0]) return false;
  const now = clockMs();
  if (!Number.isFinite(data.at) || data.at > now + 100 || now - data.at >= micFreshMs) return true;
  updateControls(state, data, now);
  if (data.type === 'controls') return true;
  if (state.clockZero === undefined) {
    if (state.controls?.inCall !== true || state.capture.state !== 'running') return true;
    clearTimeout(state.armTimer);
    state.clockZero = state.capture.currentTime;
    state.live = useTurbo(state);
    state.writer.port.postMessage('begin');
  }
  const elapsed = Math.max(0, state.capture.currentTime - state.clockZero - Math.max(0, now - data.at) / 1000);
  const previous = state.lastSignal;
  if (previous && elapsed <= previous.at) return true;
  if (previous) appendTimeline(state, previous.at, Math.min(elapsed, previous.at + 0.5), previous.active);
  const active = data.active.slice(0, 80)
    .filter(speaker => typeof speaker.id === 'string' && typeof speaker.name === 'string')
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!state.preferences.displayName && typeof data.self?.name === 'string') state.selfName = data.self.name.slice(0, 120);
  if (Array.isArray(data.participants)) {
    for (const name of data.participants.slice(0, 100)) {
      if (state.participants.size < 100 && typeof name === 'string' && name.trim()) state.participants.add(name.trim().slice(0, 120));
    }
  }
  state.lastSignal = {at: elapsed, active};
  return true;
}

function silenceMicrophone(state) {
  if (!state.micGate) return;
  const time = state.capture.currentTime;
  state.micGate.gain.cancelScheduledValues(time);
  state.micGate.gain.setValueAtTime(0, time);
}

async function cleanup(state) {
  state.live?.close();
  clearTimeout(state.armTimer);
  clearTimeout(state.leaveTimer);
  for (const stream of [state.remote, state.mic]) stream?.getTracks().forEach(track => track.stop());
  await Promise.allSettled([state.playback?.close(), state.capture?.close()]);
}

function appendMic(state, micRanges) {
  for (const [from, to] of micRanges) {
    const start = from / SAMPLE_RATE;
    const end = to / SAMPLE_RATE;
    const previous = state.micRanges.at(-1);
    if (previous && start - previous.end <= 0.08) previous.end = end;
    else state.micRanges.push({start, end, speakers: [{id: selfId, name: state.selfName || 'Você'}]});
  }
}

async function start(data) {
  if (current || starting) throw new Error('Já existe uma reunião em gravação.');
  starting = true;
  finalizer.pause();
  const preferences = {...DEFAULT_PREFERENCES, ...data.preferences};
  const state = {id: crypto.randomUUID(), tabId: data.tabId, tabUrl: data.tabUrl,
    documentId: data.documentId, documentToken: data.documentToken,
    language: Object.hasOwn(TRANSCRIPTION_LANGUAGES, data.language) ? data.language : preferences.transcriptionLanguage,
    preferences, selfName: preferences.displayName, chat: [],
    participants: new Set(Array.isArray(data.participants) ? data.participants.slice(0, 100) : []),
    startedAt: Date.now(), timeline: [], micRanges: [], index: 0, pending: Promise.resolve(), savedSamples: 0};
  let rowCreated = false;
  try {
    state.remote = await navigator.mediaDevices.getUserMedia({
      audio: {mandatory: {chromeMediaSource: 'tab', chromeMediaSourceId: data.streamId}}, video: false
    });
    state.playback = new AudioContext();
    if (data.outputDevice) {
      try {
        await state.playback.setSinkId(data.outputDevice);
      } catch {
        throw new Error('A saída de áudio escolhida está indisponível. Confira os dispositivos de áudio da extensão.');
      }
    }
    state.playback.createMediaStreamSource(state.remote).connect(state.playback.destination);
    await state.playback.resume();
    if (data.includeMic) {
      try {
        state.mic = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true, noiseSuppression: true,
            ...(data.inputDevice ? {deviceId: {exact: data.inputDevice}} : {})
          }, video: false
        });
      } catch {
        throw new Error(data.inputDevice
          ? 'O microfone escolhido está indisponível. Confira os dispositivos de áudio da extensão.'
          : 'Autorize o microfone em Dispositivos de áudio antes de gravar.');
      }
    }
    state.capture = new AudioContext({sampleRate: SAMPLE_RATE});
    await state.capture.audioWorklet.addModule('pcm-worklet.js');
    state.writer = new AudioWorkletNode(state.capture, 'pcm-recorder', {
      numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
      processorOptions: {recordMic: Boolean(state.mic), blockSamples: AUDIO_BLOCK_SAMPLES}
    });
    state.writer.port.onmessage = ({data: block}) => {
      if (block.done) return state.drained?.();
      if (block.preview) {
        if (!state.stopping) state.live?.checkpoint(block, state.timeline, state.selfName);
        return;
      }
      appendMic(state, block.micRanges);
      const index = state.index++;
      // Keep the persisted intervals consistent with the audio checkpoint.
      const timeline = structuredClone(state.timeline);
      const microphone = structuredClone(state.micRanges);
      state.pending = state.pending.then(async () => {
        if (state.error) return;
        await storeBlock(state.id, index, block.remote, block.local, block.samples, timeline, microphone);
        state.savedSamples = block.samples;
      }).catch(() => {
        state.error = 'Espaço local insuficiente ou falha ao salvar o áudio.';
        stop(state.tabId).catch(() => {});
      });
      if (block.samples >= limit) {
        state.note = 'A gravação atingiu o limite de duas horas.';
        stop(state.tabId).catch(() => {});
      }
    };

    await saveSession({id: state.id, createdAt: state.startedAt, status: 'recording', samples: 0,
      title: typeof data.title === 'string' ? data.title.slice(0, 160) : '', spaceId: preferences.defaultSpace,
      language: state.language, participantNames: [...state.participants], selfName: state.selfName,
      timeline: [], microphone: [], segments: [], chat: []});
    rowCreated = true;
    state.remote.getAudioTracks()[0].addEventListener('ended', () => stop(state.tabId).catch(() => {}));
    current = state;
    state.remoteGate = state.capture.createGain();
    state.remoteGate.gain.value = 0;
    state.capture.createMediaStreamSource(state.remote).connect(state.remoteGate);
    state.remoteGate.connect(state.writer, 0, 0);
    if (state.mic) {
      state.micGate = state.capture.createGain();
      state.micGate.gain.value = 0;
      state.capture.createMediaStreamSource(state.mic).connect(state.micGate);
      state.micGate.connect(state.writer, 0, 1);
      state.micReady = true;
      state.capture.addEventListener('statechange', () => {
        if (state.controls) {
          state.controls.micOn = null;
          silenceMicrophone(state);
        }
      });
      state.mic.getAudioTracks()[0].addEventListener('ended', () => {
        state.micReady = false;
        silenceMicrophone(state);
      });
    }
    // The processor emits silence to the output and preserves the tab sound separately.
    state.writer.connect(state.capture.destination);
    await state.capture.resume();
    state.armTimer = setTimeout(() => {
      state.note = 'A extensão perdeu o contato com a reunião antes de receber áudio.';
      stop(state.tabId).catch(() => {});
    }, 5000);
    await notify({recording: true, tabId: state.tabId});
    return status();
  } catch (error) {
    if (current === state) current = undefined;
    await cleanup(state);
    if (rowCreated) await removeSession(state.id).catch(() => {});
    throw error;
  } finally {
    starting = false;
    if (!current) finalizer.resume();
  }
}

async function stop(tabId) {
  const state = current;
  if (!state || (tabId !== undefined && tabId !== state.tabId)) return {};
  if (state.stopping) return state.stopping;
  state.live?.close();
  state.stopping = (async () => {
    clearTimeout(state.leaveTimer);
    clearTimeout(state.armTimer);
    silenceMicrophone(state);
    const finalTime = state.capture.currentTime - state.clockZero;
    const last = state.lastSignal;
    if (last) appendTimeline(state, last.at, Math.min(finalTime, last.at + 0.5), last.active);
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 1700);
      state.drained = () => { clearTimeout(timer); resolve(); };
      state.writer.port.postMessage('finish');
    });
    await cleanup(state);
    await state.pending;
    let error;
    try {
      const saved = await updateSession(state.id, session => ({
        ...session,
        status: session.samples ? 'transcribing' : 'ready',
        participantNames: [...state.participants], selfName: state.selfName, language: state.language, chat: state.chat,
        note: state.error || state.note || (state.mic && !state.micReady ? 'O microfone foi desconectado durante a gravação.' : '')
          || (state.savedSamples ? '' : 'Nenhum áudio foi capturado.'),
        // Use the last guaranteed checkpoint if a disk write failed.
        ...(state.error ? {} : {timeline: state.timeline, microphone: state.micRanges})
      }));
      if (saved.status === 'transcribing') finalizer.enqueue(state.id);
    } catch {
      error = 'O áudio pode ser recuperado em Minhas reuniões.';
    } finally {
      current = undefined;
      await notify({recording: false, tabId: state.tabId, completedId: state.id,
        openAfterMeeting: state.preferences.openAfterMeeting});
      finalizer.resume();
    }
    return {id: state.id, error};
  })();
  return state.stopping;
}

async function updateRecording(message) {
  const state = current;
  if (!state || state.stopping || state.id !== message.id || state.tabId !== message.tabId) return {};
  if (message.type === 'language' && Object.hasOwn(TRANSCRIPTION_LANGUAGES, message.language)) {
    state.language = message.language;
    state.live?.setLanguage(state.language);
    await updateSession(state.id, row => ({...row, language: state.language}));
  } else if (message.type === 'chat' && state.preferences.saveMeetingChat && state.chat.length < 1000) {
    const {name, text, at} = message.entry || {};
    const elapsed = (Date.now() - state.startedAt) / 1000;
    if (typeof name !== 'string' || !name.trim() || typeof text !== 'string' || !text.trim() ||
        !Number.isFinite(at) || at < 0 || at > elapsed + 10) return {};
    state.chat.push({name: name.trim().slice(0, 120), text: text.trim().slice(0, 2000), at});
    if (state.chat.length % 5 === 1) {
      const chat = structuredClone(state.chat);
      await updateSession(state.id, row => row.status === 'recording' ? {...row, chat} : row);
    }
  }
  return {ok: true};
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.target !== 'recorder' || sender.id !== chrome.runtime.id) return;
  if (message.type === 'signals' || message.type === 'controls') {
    const recording = Boolean(current && !current.stopping && readSignals(current, message, sender) && !current?.stopping);
    reply({recording});
    return;
  }
  if (sender.tab || sender.url && sender.url !== chrome.runtime.getURL('background.js')) return;
  if (message.type === 'status') return void reply({...status(),
    finalizing: typeof message.id === 'string' && finalizer.includes(message.id)});
  if (message.type === 'warm-turbo') {
    prepareTurbo(message.instantPreview !== false);
    return void reply({});
  }
  if (message.type === 'microphone-permission') {
    navigator.permissions.query({name: 'microphone'})
      .then(permission => reply({granted: permission.state === 'granted'}), () => reply({granted: false}));
    return true;
  }
  if (!['start', 'stop', 'language', 'chat'].includes(message.type)) return;
  const operation = message.type === 'start' ? start(message) :
    message.type === 'stop' ? stop(message.tabId) : updateRecording(message);
  operation.then(reply, error => reply({error: error.message}));
  return true;
});

finalizer.restore().catch(error => console.error('Fila local de transcrição:', error));
