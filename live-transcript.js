import {SAMPLE_RATE} from './db.js';
import {joinWords} from './asr-windows.js';
import {makeSegments} from './timeline.js';

const OPENING_PAD = Math.round(0.24 * SAMPLE_RATE);
const OPENING_AUDIO = Math.round(2.18 * SAMPLE_RATE);
const PREVIEW_PAUSE = Math.round(0.48 * SAMPLE_RATE);
const SAME_SPEAKER_PAUSE = Math.round(0.85 * SAMPLE_RATE);
const CONTEXT = Math.round(1.1 * SAMPLE_RATE);
const MIN_CORE = Math.round(3.5 * SAMPLE_RATE);
const MAX_CORE = 5 * SAMPLE_RATE;
const PREVIEW_LOOKBACK = 36 * SAMPLE_RATE;
const CORRECTION_BUFFER = 90 * SAMPLE_RATE;
const SPEECH_PAUSE = Math.round(0.9 * SAMPLE_RATE);
const LONG_PHRASE = Math.round(4.5 * SAMPLE_RATE);
const POLISH_IDLE = Math.round(2.7 * SAMPLE_RATE);
const POLISH_AFTER_PREVIEW = Math.round(5.5 * SAMPLE_RATE);
const POLISH_MAX_WAIT = 45 * SAMPLE_RATE;
const MAX_CLOSED_PHRASE = 10 * SAMPLE_RATE;
const RECENT_LIMIT = 8;
const midpoint = word => (word.start + word.end) / 2;

function signalBuffer(buffer) {
  if (!buffer) return Infinity;
  const samples = new Int16Array(buffer);
  const frames = SAMPLE_RATE / 50;
  for (let i = 0; i + frames <= samples.length; i += frames) {
    let energy = 0;
    for (let j = i; j < i + frames; j++) energy += samples[j] ** 2;
    if (energy >= frames * 110 ** 2) return i;
  }
  return Infinity;
}

function clip(blocks, track, from, to) {
  return new Blob(blocks.map(block => block[track].slice(
    2 * Math.max(0, from - block.from), 2 * (to - block.from)
  )));
}

export function createLiveTranscript({prime = false, instantPreview = false} = {}) {
  let latest = 0;
  let cursor = 0;
  let timeline = [];
  let selfName = 'Você';
  let language = 'pt';
  const blocks = [];
  let worker;
  let warmed = false;
  let pending;
  let sequence = 0;
  let segments = [];
  const previews = [];
  const openings = [];
  const lastVoiceOnTrack = [-Infinity, -Infinity];
  let lastRemoteSpeaker;
  let speechStart;
  let lastVoice;
  let lastOpening = -Infinity;
  let lastPolishOpening = -Infinity;
  const closedPhrases = [];
  const committed = [{words: [], window: null, settledThrough: 0}, {words: [], window: null, settledThrough: 0}];
  let status = 'Preparando o Whisper Turbo local…';
  let backend;

  function close() {
    worker?.terminate();
    worker = undefined;
    timeline = [];
    blocks.length = 0;
    closedPhrases.length = 0;
    openings.length = 0;
    committed.forEach(track => { track.words = []; });
    previews.length = 0;
  }

  function failed() {
    status = 'O Turbo ao vivo ficou indisponível. O áudio continua sendo gravado para a revisão.';
    close();
  }

  function send(data) {
    try { worker.postMessage(data); }
    catch { failed(); }
  }

  function queue(from, to, coreStart, coreEnd, {opening, polish = false} = {}) {
    const selected = blocks.filter(block => block.from < to && block.samples > from);
    const remotePcm = clip(selected, 'remote', from, to);
    const localPcm = selected.every(block => block.local) ? clip(selected, 'local', from, to) : null;
    pending = {
      opening,
      polish,
      language,
      coreEnd,
      window: {from: from / SAMPLE_RATE, to: to / SAMPLE_RATE,
        coreStart: coreStart / SAMPLE_RATE, coreEnd: coreEnd / SAMPLE_RATE}
    };
    const live = opening ? {fast: true, track: opening.track} : {fast: false};
    send({pcm: remotePcm, remotePcm, localPcm, live, language});
  }

  function next() {
    if (!worker || !warmed || pending || !blocks.length) return;
    const earliest = blocks[0].from;
    const recent = Math.max(earliest, latest - PREVIEW_LOOKBACK);
    while (openings.length && openings[0].start < recent) openings.shift();
    const opening = openings[0];
    if (opening) {
      const from = Math.max(earliest, opening.start - OPENING_PAD);
      const to = opening.start + OPENING_AUDIO;
      if (latest < to) return;
      // The Silero check in the worker confirms that this energy is speech.
      openings.shift();
      return queue(from, to, from, to, {opening});
    }
    while (closedPhrases.length && closedPhrases[0].start < earliest) closedPhrases.shift();
    const phrase = closedPhrases[0];
    if (phrase) {
      const afterPreview = speechStart !== undefined && lastOpening >= speechStart &&
        lastOpening > Math.max(phrase.end, lastPolishOpening) && latest - lastOpening <= POLISH_AFTER_PREVIEW;
      // Give a nearby turn priority over the expensive second pass on a long phrase.
      if (phrase.end - phrase.start <= LONG_PHRASE || latest - lastVoice >= POLISH_IDLE ||
          (instantPreview && afterPreview) || latest - phrase.end >= POLISH_MAX_WAIT) {
        if (afterPreview) lastPolishOpening = lastOpening;
        closedPhrases.shift();
        return queue(Math.max(earliest, phrase.start - OPENING_PAD), phrase.end + SPEECH_PAUSE,
          phrase.start, phrase.end, {polish: true});
      }
      if (speechStart === undefined) return;
    }
    // Give a short phrase that's just gone quiet time to close before decoding it twice.
    if (speechStart !== undefined && latest > lastVoice && lastVoice - speechStart <= MAX_CLOSED_PHRASE) return;
    const coreStart = Math.max(cursor, recent);
    const coreEnd = Math.min(latest - CONTEXT, coreStart + MAX_CORE);
    if (coreEnd - coreStart < MIN_CORE) return;
    const from = Math.max(earliest, coreStart - CONTEXT);
    const to = coreEnd + CONTEXT;
    queue(from, to, coreStart, coreEnd);
  }

  function refresh() {
    const [remote, local] = committed.map((track, i) => {
      let words = track.words;
      for (const preview of previews) {
        const draft = preview.tracks[i];
        if (!draft?.length) continue;
        const end = draft.at(-1).end;
        words = [
          ...words.filter(word => midpoint(word) < preview.start),
          ...draft,
          ...words.filter(word => midpoint(word) > end)
        ];
      }
      return words;
    });
    const mic = [{start: 0, end: latest / SAMPLE_RATE, speakers: [{id: 'local:mic', name: selfName}]}];
    segments = [
      ...makeSegments(remote, timeline, []),
      ...makeSegments(local, mic, [])
    ].sort((a, b) => a.start - b.start).slice(-RECENT_LIMIT);
    sequence++;
  }

  function commit(added, window, polish) {
    let changed = false;
    for (const [i, words] of added.entries()) {
      const track = committed[i];
      if (polish && words.length) {
        // The complete phrase has both sides of the seam, so replace that region as a unit.
        const before = track.words.filter(word => word.end <= window.from);
        const after = track.words.filter(word => word.start >= window.to);
        track.words = [...before, ...words, ...after].slice(-256);
        track.settledThrough = Math.max(track.settledThrough, window.to);
        if (!after.length) track.window = window;
        changed = true;
      } else if (words.some(word => word.start >= track.settledThrough)) {
        const incoming = words.filter(word => word.start >= track.settledThrough);
        const settled = track.words.filter(word => word.start < track.settledThrough);
        const tail = track.words.slice(settled.length);
        track.words = [...settled, ...(track.window ? joinWords(tail, track.window, incoming, window) : incoming)].slice(-256);
        track.window = window;
        changed = true;
      }
    }
    return changed;
  }

  function resolvePreviews(tracks, window, polish) {
    for (let index = previews.length - 1; index >= 0; index--) {
      const preview = previews[index];
      if (!polish && (window.from > preview.start || window.to < preview.start)) continue;
      for (const [i, words] of tracks.entries()) {
        const draft = preview.tracks[i];
        if (!draft?.length || !words.length) continue;
        const first = draft[0];
        const last = draft.at(-1);
        const coversOpening = words.some(word => word.end >= first.start - 0.1 &&
          word.start <= first.end + 0.2) && words.some(word => word.end >= last.end - 0.18);
        // A whole-phrase result owns the draft that started in its core, even if noisy
        // provisional timestamps put trailing words into the silence after the phrase.
        const samePhrase = polish && preview.start >= window.coreStart - 0.18 &&
          preview.start <= window.coreEnd && first.end >= window.coreStart - 0.18;
        if (polish ? samePhrase : coversOpening) {
          preview.tracks[i] = [];
        }
      }
      if (!preview.tracks.some(words => words.length)) previews.splice(index, 1);
    }
  }

  try {
    worker = new Worker('transcribe.js', {type: 'module'});
    worker.onerror = failed;
    worker.onmessageerror = failed;
    worker.onmessage = ({data}) => {
      if (data.type === 'error') return failed();
      if (data.backend) backend = data.backend;
      if (data.type === 'progress') {
        status = data.text;
        return;
      }
      if (data.type === 'warmed') {
        warmed = true;
        status = 'Aguardando as próximas falas…';
        return next();
      }
      if (data.type !== 'done' || !pending) return;
      const {window, coreEnd, opening, polish} = pending;
      if (pending.language !== language) {
        pending = undefined;
        next();
        return;
      }
      const added = data.wordsByTrack.map(words => words.map(word => ({
        ...word, start: word.start + window.from, end: word.end + window.from
      })));
      const haveWords = added.some(words => words.length);
      if (opening !== undefined) {
        if (haveWords) {
          const start = opening.start / SAMPLE_RATE;
          lastOpening = opening.start;
          previews.push({start, tracks: added.map(words => words.filter(word => midpoint(word) >= start - 0.08))});
          if (previews.length > RECENT_LIMIT) previews.shift();
          const through = added[opening.track]?.at(-1)?.end ?? start;
          while (openings[0]?.track === opening.track && openings[0].start / SAMPLE_RATE < through - 0.05) {
            openings.shift();
          }
          refresh();
        }
      } else {
        if (haveWords && commit(added, window, polish)) {
          resolvePreviews(added, window, polish);
          refresh();
        }
        cursor = Math.max(cursor, coreEnd);
      }
      status = 'Aguardando as próximas falas…';
      pending = undefined;
      next();
    };
    send({warm: true, prime});
  } catch { failed(); }

  return {
    checkpoint(block, speakers, name) {
      if (!worker) return;
      const {remote, local, samples} = block;
      const from = samples - remote.byteLength / 2;
      const signals = [signalBuffer(remote), signalBuffer(local)];
      for (const [track, signal] of signals.entries()) {
        if (!Number.isFinite(signal)) continue;
        const start = from + signal;
        let pause = instantPreview ? SAME_SPEAKER_PAUSE : PREVIEW_PAUSE;
        if (instantPreview && track === 0) {
          const at = start / SAMPLE_RATE;
          const span = speakers.findLast(item => item.start <= at && item.end >= at - 0.25 && item.speakers.length === 1);
          const speaker = span?.speakers[0].id;
          if (speaker && lastRemoteSpeaker && speaker !== lastRemoteSpeaker) pause = PREVIEW_PAUSE;
          if (speaker) lastRemoteSpeaker = speaker;
        }
        if (start - lastVoiceOnTrack[track] >= pause) {
          // Keep pending turn starts in order while the single Turbo worker is busy.
          openings.push({start, track});
          openings.sort((a, b) => a.start - b.start);
          if (openings.length > RECENT_LIMIT) openings.shift();
        }
        lastVoiceOnTrack[track] = samples;
      }
      const signal = from + Math.min(...signals);
      if (Number.isFinite(signal)) {
        speechStart ??= signal;
        lastVoice = samples;
      } else if (speechStart !== undefined && samples - lastVoice >= SPEECH_PAUSE) {
        if (lastVoice - speechStart <= MAX_CLOSED_PHRASE && lastVoice - speechStart >= OPENING_PAD) {
          closedPhrases.push({start: speechStart, end: lastVoice});
        }
        speechStart = undefined;
      }
      blocks.push({remote, local, samples, from});
      latest = samples;
      // Keep audio for queued whole-phrase corrections without delaying the live preview.
      while (blocks[0].samples <= latest - CORRECTION_BUFFER) blocks.shift();
      const until = Math.min(blocks[0].from / SAMPLE_RATE, committed[0].words[0]?.start ?? Infinity);
      timeline = speakers.filter(span => span.end > until);
      selfName = name || 'Você';
      next();
    },
    getStatus() {
      const queuedSeconds = Math.floor((latest - Math.max(cursor, latest - PREVIEW_LOOKBACK)) / SAMPLE_RATE);
      return {sequence, segments, provisional: previews.some(item => item.tracks.some(words => words.length)),
        status, backend, queuedSeconds};
    },
    setLanguage(value) { language = value; },
    instantPreview,
    available: () => Boolean(worker),
    close
  };
}
