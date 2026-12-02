import {clipRange, readClip, selectTargetText} from './turbo-audio.js';
import {createTurboEngine} from './turbo-engine.js';

let active = false;
self.onmessage = async ({data}) => {
  if (active) return;
  active = true;
  const start = performance.now();
  let engine;
  try {
    const {pcm, start: segmentStart, end: segmentEnd, backend: preference = 'auto', language = 'pt'} = data || {};
    if (!(pcm instanceof Blob)) throw new Error('O áudio gravado está indisponível.');
    if (!['auto', 'webgpu', 'wasm'].includes(preference)) throw new Error('Modo de execução desconhecido.');
    const range = clipRange(pcm.size, segmentStart, segmentEnd);
    const audio = await readClip(pcm, range);
    engine = createTurboEngine(preference, progress => self.postMessage(progress));
    const result = await engine.decode(audio, {language});
    const text = selectTargetText(result.chunks, range);
    if (!text) throw new Error('Nenhuma palavra foi reconhecida no intervalo selecionado.');
    const {backend, loadMs, inferenceMs, adapter} = result;
    self.postMessage({type: 'done', text, backend, loadMs, inferenceMs, elapsedMs: Math.round(performance.now() - start), adapter});
  } catch (error) {
    self.postMessage({type: 'error', message: error?.message || 'Falha no reprocessamento local.'});
  } finally {
    engine?.close();
    active = false;
  }
};
