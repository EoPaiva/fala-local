import {env, InferenceSession, Tensor} from './vendor/ort.min.mjs';
import {SAMPLE_RATE} from './db.js';

const FRAME = 512;
const CONTEXT = 64;
const BLOCK_LENGTH = FRAME * 512;
const OPEN_THRESHOLD = 0.42;
const HOLD_THRESHOLD = 0.22;
const MIN_SPEECH_FRAMES = 3;
const MIN_PAUSE_FRAMES = 7;

env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href;
env.wasm.numThreads = 1;
env.wasm.proxy = false;
const model = new URL('./models/silero-vad/silero_vad.onnx', import.meta.url).href;
let session;

export async function detectSpeech(pcm, progress = () => {}, openingOnly = false) {
  session ??= InferenceSession.create(model, {executionProviders: ['wasm']}).catch(error => {
    session = undefined;
    throw error;
  });
  const detector = await session;
  let state = new Tensor('float32', new Float32Array(256), [2, 1, 128]);
  const sampleRate = new Tensor('int64', BigInt64Array.of(BigInt(SAMPLE_RATE)), []);
  const input = new Float32Array(FRAME + CONTEXT);
  const inputTensor = new Tensor('float32', input, [1, input.length]);
  const total = Math.floor(pcm.size / 2);
  const spans = [];
  let openAt = -1;
  let start = -1;
  let pauseAt = -1;

  for (let offset = 0; offset < total; offset += BLOCK_LENGTH) {
    const buffer = await pcm.slice(offset * 2, (offset + BLOCK_LENGTH) * 2).arrayBuffer();
    const raw = new Int16Array(buffer);
    let peak = 0;
    for (const sample of raw) peak = Math.max(peak, Math.abs(sample));
    const gain = Math.max(1, Math.min(8, 4915 / Math.max(1, peak))) / 32768;

    for (let j = 0; j < raw.length; j += FRAME) {
      input.copyWithin(0, FRAME);
      for (let i = 0; i < FRAME; i++) input[i + CONTEXT] = (raw[j + i] ?? 0) * gain;
      const result = await detector.run({input: inputTensor, state, sr: sampleRate});
      const probability = result.output.data[0];
      state = result.stateN;
      const at = offset + j;

      if (start < 0) {
        if (probability >= OPEN_THRESHOLD) {
          if (openAt < 0) openAt = at;
          if (at - openAt >= FRAME * (MIN_SPEECH_FRAMES - 1)) {
            start = openAt;
            if (openingOnly) return [{start: start / SAMPLE_RATE, end: total / SAMPLE_RATE}];
          }
        } else openAt = -1;
      } else if (probability < HOLD_THRESHOLD) {
        if (pauseAt < 0) pauseAt = at;
        if (at - pauseAt >= FRAME * (MIN_PAUSE_FRAMES - 1)) {
          spans.push({start: start / SAMPLE_RATE, end: pauseAt / SAMPLE_RATE});
          start = -1;
          openAt = -1;
          pauseAt = -1;
        }
      } else pauseAt = -1;
    }
    progress(Math.min(1, (offset + raw.length) / total));
  }

  if (start >= 0) {
    spans.push({start: start / SAMPLE_RATE, end: (pauseAt >= 0 ? pauseAt : total) / SAMPLE_RATE});
  }
  return spans;
}
