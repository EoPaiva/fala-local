import {SAMPLE_RATE} from './db.js';
import {makeSegments} from './timeline.js';
import {detectSpeech} from './asr-vad.js';
import {joinWords, speechWindows} from './asr-windows.js';
import {createTurboEngine} from './turbo-engine.js';

let progressValue = 0;
let backend;
const engine = createTurboEngine('auto', update => {
  backend = update.backend;
  self.postMessage({...update, value: progressValue});
});
const wordKey = word => word.text.trim().toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]/gu, '');

function progress(value, text) {
  progressValue = value;
  self.postMessage({type: 'progress', value, text, backend});
}

async function prepare(pcm, index, count, fast) {
  const duration = pcm.size / (2 * SAMPLE_RATE);
  const spans = await detectSpeech(pcm, value => progress(
    0.1 * (index + value) / count, 'Localizando as falas para o Turbo…'
  ), fast);
  // Fast clips already have an onset and pre-roll. Use Silero as a speech gate here.
  if (fast && spans.length) return [{from: 0, to: duration, coreStart: 0, coreEnd: duration}];
  return speechWindows(spans, duration);
}

async function decodeWindow(pcm, window, live, language) {
  const from = Math.round(window.from * SAMPLE_RATE);
  const to = Math.round(window.to * SAMPLE_RATE);
  const offset = from / SAMPLE_RATE;
  const raw = new Int16Array(await pcm.slice(from * 2, to * 2).arrayBuffer());
  let peak = 0;
  for (const sample of raw) peak = Math.max(peak, Math.abs(sample));
  const gain = Math.max(1, Math.min(8, 6553 / Math.max(1, peak))) / 32768;
  const part = Float32Array.from(raw, sample => sample * gain);
  const result = await engine.decode(part, {short: Boolean(live), fast: live?.fast, language});
  backend = result.backend;
  const words = [];
  for (const chunk of result.chunks || []) {
    const [localStart, localEnd] = chunk.timestamp || [];
    if (!Number.isFinite(localStart) || !chunk.text?.trim()) continue;
    const wordStart = Math.max(offset, offset + localStart);
    const wordEnd = Math.min(to / SAMPLE_RATE, offset + (Number.isFinite(localEnd) ? localEnd : localStart + 0.2));
    const center = (wordStart + wordEnd) / 2;
    if (live && (center < window.coreStart - 0.22 || center > window.coreEnd + 0.20)) continue;
    // A later overlapping window can resolve words that touch the audio cutoff.
    if (live?.fast && wordEnd > to / SAMPLE_RATE - 0.085) continue;
    if (wordEnd > wordStart) words.push({start: wordStart, end: wordEnd, text: chunk.text});
  }
  words.sort((a, b) => a.start - b.start);
  if (!live) return words;
  return words.filter((word, i) => {
    const previous = words[i - 1];
    if (!previous || wordKey(word) !== wordKey(previous)) return true;
    const gap = word.start - previous.end;
    const duration = word.end - word.start;
    const clippedRepeat = live.fast && wordKey(word).length >= 5 && duration < 0.145 &&
      previous.end - previous.start > 2.6 * duration && gap < 0.028;
    return gap >= -0.045 && !clippedRepeat;
  });
}

async function transcribe({pcm, remotePcm, localPcm, timeline = [], microphone = [], live, selfName, language = 'pt'}) {
  progress(0, 'Localizando as falas para o Turbo…');
  const stems = remotePcm?.size && localPcm?.size && remotePcm.size === localPcm.size;
  const tracks = stems ? [remotePcm, localPcm] : [pcm];
  const jobs = [];
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    const otherTrack = live?.fast && Number.isInteger(live.track) && live.track !== i;
    const silent = otherTrack || (live && !new Int16Array(await track.arrayBuffer()).some(sample => sample !== 0));
    jobs.push(silent ? [] : await prepare(track, i, tracks.length, live?.fast));
  }
  const count = jobs.reduce((total, windows) => total + windows.length, 0);
  if (!count) return live ? tracks.map(() => []) : [];

  const transcripts = [];
  let completed = 0;
  for (let i = 0; i < jobs.length; i++) {
    let words = [];
    let previous;
    for (const window of jobs[i]) {
      const decoded = await decodeWindow(tracks[i], window, live, language);
      words = previous ? joinWords(words, previous, decoded, window) : decoded;
      previous = window;
      progress(0.1 + 0.9 * ++completed / count, 'Transcrevendo com Whisper Turbo neste computador…');
    }
    transcripts.push(words);
  }

  if (live) return transcripts;
  if (!stems) return makeSegments(transcripts[0], timeline, microphone);
  const name = selfName || microphone.flatMap(span => span.speakers).find(speaker => speaker.id === 'local:mic')?.name || 'Você';
  const localSpeaker = [{
    start: 0, end: localPcm.size / (2 * SAMPLE_RATE), speakers: [{id: 'local:mic', name}]
  }];
  const segments = [
    ...makeSegments(transcripts[0], timeline, []),
    ...makeSegments(transcripts[1], localSpeaker, [])
  ].sort((a, b) => a.start - b.start);
  return segments.map((segment, id) => ({...segment, id}));
}

self.onmessage = async ({data}) => {
  try {
    if (data?.warm === true) {
      const [state] = await Promise.all([
        engine.warm({prime: data.prime}),
        detectSpeech(new Blob())
      ]);
      backend = state.backend;
      self.postMessage({type: 'warmed', backend});
      return;
    }
    const result = await transcribe(data);
    self.postMessage({type: 'done', ...(data.live ? {wordsByTrack: result} : {segments: result}), model: 'turbo', backend});
  } catch (error) {
    console.error('Transcrição local:', error);
    self.postMessage({type: 'error', message: error.message || 'Falha na transcrição local.'});
  }
};
