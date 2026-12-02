import {SAMPLE_RATE, updateSession} from './db.js';

function words(text) {
  return text.normalize('NFC').toLocaleLowerCase('pt-BR')
    .replace(/(?<!\p{L})(?:\p{L}\.)+\p{L}(?!\p{L})/gu, acronym => acronym.replaceAll('.', ''))
    .replace(/(?<=\p{L})[-'’](?=\p{L})/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

export function comparisonLabel(comparison) {
  const basis = comparison.basis === 'small' ? 'Small × Turbo' : 'Texto salvo × Turbo';
  return basis + (comparison.differs ? ' · Divergência' : ' · Coincidem');
}

export function sourceForSegment(tracks, segment) {
  const isolated = segment.speakerId === 'local:mic' ? tracks?.localPcm : tracks?.remotePcm;
  return isolated?.size ? isolated : tracks?.pcm;
}

export function clipIndices(pcm, {start, end}) {
  const duration = (pcm?.size || 0) / (2 * SAMPLE_RATE);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || start >= duration) return null;
  return [2 * Math.floor(start * SAMPLE_RATE), 2 * Math.min(pcm.size / 2, Math.ceil(end * SAMPLE_RATE))];
}

export function canCompare(pcm, segment) {
  return Boolean(clipIndices(pcm, segment) && Math.min(segment.end, pcm.size / (2 * SAMPLE_RATE)) - segment.start <= 24);
}

export function startTurbo(pcm, segment, onProgress, language = 'pt') {
  const worker = new Worker('turbo-worker.js', {type: 'module'});
  let rejectResult;
  const result = new Promise((resolve, reject) => {
    rejectResult = reject;
    worker.onerror = () => reject(new Error('Falha ao abrir o Turbo. Confira se a pasta da extensão está completa.'));
    worker.onmessageerror = () => reject(new Error('Não foi possível receber o resultado do Turbo.'));
    worker.onmessage = ({data}) => {
      if (data?.type === 'progress') onProgress(data.text || 'Reprocessando o trecho…');
      if (data?.type === 'error') reject(new Error(data.message || 'Não foi possível reprocessar este trecho.'));
      if (data?.type !== 'done') return;
      const text = typeof data.text === 'string' ? data.text.trim() : '';
      if (!words(text)) reject(new Error('O Turbo não encontrou fala neste trecho.'));
      else resolve({text, backend: data.backend});
    };
    worker.postMessage({
      pcm, start: segment.start, end: Math.min(segment.end, pcm.size / (2 * SAMPLE_RATE)), backend: 'auto', language
    });
  }).finally(() => worker.terminate());
  return {result, cancel: () => rejectResult(new DOMException('Comparação cancelada.', 'AbortError'))};
}

function baselineFor(segment) {
  return typeof segment.smallText === 'string'
    ? {basis: 'small', baseline: segment.smallText}
    : {basis: 'saved', baseline: segment.text};
}

export async function saveComparison(sessionId, segment, result) {
  const original = baselineFor(segment);
  const comparison = {...original, text: result.text, backend: result.backend,
    differs: words(original.baseline) !== words(result.text)};
  let outcome;
  const record = await updateSession(sessionId, current => {
    const saved = current.segments.find(item => item.id === segment.id);
    const live = saved && baselineFor(saved);
    if (!saved || saved.start !== segment.start || saved.end !== segment.end || saved.speakerId !== segment.speakerId) {
      outcome = 'stale';
      return current;
    }
    if (saved.turboComparison) {
      outcome = 'existing';
      return current;
    }
    if (live.basis !== original.basis || live.baseline !== original.baseline) {
      outcome = 'stale';
      return current;
    }
    outcome = 'saved';
    return {...current, segments: current.segments.map(item =>
      item.id === segment.id ? {...item, turboComparison: comparison} : item)};
  });
  return {record, outcome};
}
