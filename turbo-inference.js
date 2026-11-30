import {env, pipeline} from './vendor/transformers.min.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.useBrowserCache = false;
env.localModelPath = new URL('./models/', import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

async function probeAdapter() {
  const adapter = await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'});
  const software = adapter?.info?.isFallbackAdapter ?? adapter?.isFallbackAdapter;
  if (!adapter || software) {
    throw new Error('O Chrome está sem um adaptador WebGPU de hardware disponível.');
  }
  const {vendor, architecture, description, device} = adapter.info || {};
  return {vendor, architecture, description, device};
}

let model;
let adapter;
let loadMs = 0;

async function recognize(audio, {short = false, fast = false, primeSeconds} = {}) {
  const config = model.processor.feature_extractor.config;
  const initialSamples = config.n_samples;
  const initialFrames = config.nb_max_frames;
  const options = {language: 'portuguese', task: 'transcribe', return_timestamps: 'word', max_new_tokens: 420};
  if (short || fast || primeSeconds) {
    const seconds = audio.length / config.sampling_rate;
    const windowSeconds = primeSeconds || (fast ? (seconds <= 2.05 ? 2.8 : 3.5) : Math.max(3, Math.ceil(seconds + 0.8)));
    config.n_samples = Math.round(windowSeconds * config.sampling_rate);
    config.nb_max_frames = config.n_samples / config.hop_length;
    options.max_new_tokens = fast ? (seconds <= 2.05 ? 14 : 11) : Math.min(96, Math.ceil(seconds * 13) + 12);
    if (fast) options.repetition_penalty = 1.1;
    options.no_repeat_ngram_size = 4;
  }
  if (primeSeconds) {
    options.max_new_tokens = 1;
    options.return_timestamps = false;
  }
  try {
    return await model(audio, options);
  } finally {
    config.n_samples = initialSamples;
    config.nb_max_frames = initialFrames;
  }
}

self.onmessage = async ({data: {audio, backend, warm, short, fast, prime}}) => {
  try {
    const deviceLabel = backend === 'webgpu' ? 'WebGPU' : 'CPU';
    if (!model) {
      const start = performance.now();
      self.postMessage({type: 'progress', backend, stage: 'loading', text: `Carregando Whisper Turbo · ${deviceLabel}…`});
      adapter = backend === 'webgpu' ? await probeAdapter() : undefined;
      model = await pipeline('automatic-speech-recognition', 'whisper-turbo', {
        device: backend, dtype: 'q4', local_files_only: true
      });
      loadMs = Math.round(performance.now() - start);
    }
    if (warm) {
      if (prime && backend === 'webgpu') {
        // Compile both short encoder shapes before the recorder hears speech.
        const silence = new Float32Array(16000);
        await recognize(silence, {primeSeconds: 2.8});
        await recognize(silence, {primeSeconds: 3.5});
      }
      self.postMessage({type: 'result', loadMs, adapter});
      return;
    }
    const start = performance.now();
    self.postMessage({type: 'progress', backend, stage: 'decoding', text: `Transcrevendo com Whisper Turbo · ${deviceLabel}…`});
    const result = await recognize(audio, {short, fast});
    self.postMessage({
      type: 'result', chunks: result.chunks,
      loadMs,
      inferenceMs: Math.round(performance.now() - start),
      adapter
    });
  } catch (error) {
    self.postMessage({type: 'error', message: error?.message || 'Falha ao executar o modelo Turbo.'});
  }
};
