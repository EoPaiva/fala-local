const SAMPLE_RATE = 16000;
const MAX_TARGET_SECONDS = 24;
const CONTEXT_SAMPLES = 3 * SAMPLE_RATE;
const MAX_CLIP_SAMPLES = 30 * SAMPLE_RATE;

export function clipRange(size, start, end) {
  if (!Number.isSafeInteger(size) || size < 2 || size % 2) {
    throw new Error('O áudio gravado está indisponível.');
  }
  const samples = size / 2;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 ||
      end <= start || start >= samples / SAMPLE_RATE || end > (samples + 1) / SAMPLE_RATE) {
    throw new Error('O horário deste trecho está fora da gravação.');
  }
  if (end - start > MAX_TARGET_SECONDS + 1 / SAMPLE_RATE) {
    throw new Error('Escolha um trecho de até 24 segundos.');
  }

  const targetFirst = Math.floor(start * SAMPLE_RATE);
  const targetLast = Math.min(samples, Math.ceil(end * SAMPLE_RATE));
  const first = Math.max(0, targetFirst - CONTEXT_SAMPLES);
  const last = Math.min(samples, targetLast + CONTEXT_SAMPLES, first + MAX_CLIP_SAMPLES);
  const offset = first / SAMPLE_RATE;
  return {
    byteStart: first * 2,
    byteEnd: last * 2,
    targetByteStart: (targetFirst - first) * 2,
    targetByteEnd: (targetLast - first) * 2,
    targetStart: start - offset,
    targetEnd: Math.min(end, samples / SAMPLE_RATE) - offset,
    duration: (last - first) / SAMPLE_RATE
  };
}

export async function readClip(pcm, range) {
  const view = new DataView(await pcm.slice(range.byteStart, range.byteEnd).arrayBuffer());
  let peak = 0;
  let targetPeak = 0;
  for (let i = 0; i < view.byteLength; i += 2) {
    const value = Math.abs(view.getInt16(i, true));
    peak = Math.max(peak, value);
    if (i >= range.targetByteStart && i < range.targetByteEnd) targetPeak = Math.max(targetPeak, value);
  }
  if (targetPeak === 0) throw new Error('O intervalo selecionado está em silêncio.');
  const gain = Math.max(1, Math.min(8, 6553 / peak)) / 32768;
  const audio = new Float32Array(view.byteLength / 2);
  for (let i = 0; i < audio.length; i++) audio[i] = view.getInt16(i * 2, true) * gain;
  return audio;
}

export function selectTargetText(chunks, range) {
  const words = [];
  for (const chunk of chunks || []) {
    const [start, suppliedEnd] = chunk?.timestamp || [];
    if (!Number.isFinite(start) || start < 0 || start >= range.duration || !chunk.text?.trim()) continue;
    const end = Math.min(range.duration, Number.isFinite(suppliedEnd) && suppliedEnd > start
      ? suppliedEnd : start + 0.2);
    const center = (start + end) / 2;
    if (center >= range.targetStart && center < range.targetEnd) words.push({start, text: chunk.text});
  }
  let sentence = '';
  for (const {text} of words.sort((a, b) => a.start - b.start)) {
    sentence += !sentence || /^\s|^[,.;:!?…)]/u.test(text) ? text : ' ' + text;
  }
  return /[\p{L}\p{N}]/u.test(sentence) ? sentence.trim() : '';
}
