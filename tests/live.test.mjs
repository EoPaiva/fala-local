import {test} from 'node:test';
import assert from 'node:assert/strict';

globalThis.indexedDB = {open: () => ({})};
const {createLiveTranscript} = await import('../live-transcript.js');

const words = (...pairs) => pairs.map(([text, start, end]) => ({text, start, end}));
const names = [{start: 0, end: 200, speakers: [{id: 'ana', name: 'Ana'}]}];

function setup() {
  class FakeWorker {
    constructor() { worker = this; }
    requests = [];
    postMessage(value) { this.requests.push(value); }
    terminate() { this.terminated = true; }
  }
  let worker;
  globalThis.Worker = FakeWorker;
  const live = createLiveTranscript({prime: true});
  const receive = (type, wordsByTrack = [[], []]) => worker.onmessage({data: {type, backend: 'webgpu', wordsByTrack}});
  const block = (quarter, value = 0, mic = 0, speakers = names) => live.checkpoint({
    samples: quarter * 4000,
    remote: new Int16Array(4000).fill(value).buffer,
    local: new Int16Array(4000).fill(mic).buffer
  }, speakers, 'Eu');
  return {live, worker, block, receive};
}

test('anchors the provisional window on voice onset and revises the first sentence', async () => {
  const {live, worker, block, receive} = setup();
  assert.deepEqual(worker.requests, [{warm: true, prime: true}]);
  receive('warmed');
  for (let i = 1; i <= 13; i++) block(i, i >= 5 ? 900 : 0);
  assert.equal(worker.requests.length, 2);
  const fast = worker.requests.at(-1);
  assert.deepEqual(fast.live, {fast: true, track: 0});
  const pcm = new Int16Array(await fast.remotePcm.arrayBuffer());
  assert.equal(pcm.length, 38720);
  assert.equal(pcm[3839], 0);
  assert.equal(pcm[3840], 900);
  receive('done', [words([' Bela', 0.24, 0.45]), []]);
  assert.equal(live.getStatus().provisional, true);
  assert.equal(live.getStatus().segments[0].text, 'Bela');
  for (let i = 14; i <= 24; i++) block(i, 900);
  assert.deepEqual(worker.requests.at(-1).live, {fast: false});
  receive('done', [words([' Beleza,', 1, 1.37], [' bora', 1.46, 1.68]), words([' Oi.', 1.66, 1.96])]);
  assert.equal(live.getStatus().provisional, false);
  assert.deepEqual(live.getStatus().segments.map(({name, text}) => [name, text]),
    [['Ana', 'Beleza, bora'], ['Eu', 'Oi.']]);
  live.close();
  assert.equal(worker.terminated, true);
});

test('reconciles overlapping timed words, recovers an omitted word and keeps genuine repetition', () => {
  const {live, block, receive, worker} = setup();
  receive('warmed');
  for (let i = 1; i <= 20; i++) block(i, 10);
  const first = worker.requests.at(-1);
  const firstLength = first.remotePcm.size / 32000;
  const seam = firstLength - 1.1;
  receive('done', [words([' Não,', seam - 0.7, seam - 0.52],
    [' não.', seam - 0.31, seam - 0.16], [' Encaminho', seam - 0.07, seam + 0.17]), []]);
  for (let i = 21; i <= 40; i++) block(i, 10);
  const second = worker.requests.at(-1);
  const secondFrom = seam - 1.1;
  const relative = t => t - secondFrom;
  assert.notEqual(second, first);
  receive('done', [words([' não.', relative(seam - 0.3), relative(seam - 0.15)],
    [' Encaminho', relative(seam + 0.08), relative(seam + 0.30)],
    [' o', relative(seam + 0.37), relative(seam + 0.47)],
    [' orçamento.', relative(seam + 0.50), relative(seam + 0.85)]), []]);
  assert.equal(live.getStatus().segments[0].text, 'Não, não. Encaminho o orçamento.');
  live.close();
});

test('replaces an incomplete seam with the complete phrase after a pause', () => {
  const {live, worker, block, receive} = setup();
  receive('warmed');
  for (let i = 1; i <= 9; i++) block(i, 900);
  receive('done', [words([' Fechou?', 0.1, 0.54]), []]);
  for (let i = 10; i <= 20; i++) block(i, 900);
  receive('done', [words([' Fechou?', 0.1, 0.54], [' vovô.', 0.8, 1.1], [' Vou', 1.2, 1.45]), []]);
  const before = worker.requests.length;
  for (let i = 21; i <= 24; i++) block(i);
  assert.equal(worker.requests.length, before);
  for (let i = 25; i <= 31; i++) block(i);
  assert.equal(worker.requests.length, before + 1);
  receive('done', [words([' Fechou?', 0.1, 0.54], [' Vou', 0.78, 1.02], [' mandar', 1.02, 1.32],
    [' o', 1.32, 1.43], [' orçamento.', 1.43, 1.83]), []]);
  assert.equal(live.getStatus().segments[0].text, 'Fechou? Vou mandar o orçamento.');
  live.close();
});

test('shows a later opening without removing settled words, then replaces the draft', () => {
  const {live, worker, block, receive} = setup();
  receive('warmed');
  for (let i = 1; i <= 9; i++) block(i, 900);
  receive('done', [words([' Fechou?', 0.1, 0.54]), []]);
  block(10, 900);
  for (let i = 11; i <= 18; i++) block(i);
  assert.equal(worker.requests.at(-1).live.fast, false);
  receive('done', [words([' Fechou?', 0.1, 0.54], [' Pode', 0.78, 1.02],
    [' mandar.', 1.32, 1.83]), []]);
  for (let i = 19; i <= 28; i++) block(i, 900);
  assert.equal(worker.requests.at(-1).live.fast, true);
  assert.equal(worker.requests.at(-1).remotePcm.size, 38720 * Int16Array.BYTES_PER_ELEMENT);
  assert.equal(live.getStatus().segments.map(segment => segment.text).join(' '), 'Fechou? Pode mandar.');
  receive('done', [words([' Não,', 0.24, 0.49], [' não.', 0.61, 0.88]), []]);
  assert.deepEqual(live.getStatus().segments.map(segment => segment.text), ['Fechou? Pode mandar.', 'Não, não.']);
  for (let i = 29; i <= 32; i++) block(i);
  assert.equal(worker.requests.at(-1).live.fast, false);
  receive('done', [words([' Não,', 0.24, 0.49], [' não.', 0.61, 0.88], [' Amanhã.', 1.03, 1.5]), []]);
  assert.deepEqual(live.getStatus().segments.map(segment => segment.text), ['Fechou? Pode mandar.', 'Não, não. Amanhã.']);
  assert.equal(live.getStatus().provisional, false);
  live.close();
});

test('queues two onsets during an active decode and notices a microphone turn over remote speech', () => {
  const {live, worker, block, receive} = setup();
  receive('warmed');
  for (let i = 1; i <= 9; i++) block(i, 900);
  assert.deepEqual(worker.requests.at(-1).live, {fast: true, track: 0});
  for (let i = 10; i <= 28; i++) {
    block(i, i >= 14 ? 900 : 0, i >= 15 ? 750 : 0);
  }
  receive('done', [words([' Entendi.', 0.14, 0.52]), []]);
  assert.deepEqual(worker.requests.at(-1).live, {fast: true, track: 0});
  receive('done', [words([' Vou', 0.24, 0.52]), []]);
  assert.deepEqual(worker.requests.at(-1).live, {fast: true, track: 1});
  receive('done', [[], words([' Certo.', 0.24, 0.52])]);
  assert.deepEqual(live.getStatus().segments.map(({name, text}) => [name, text]),
    [['Ana', 'Entendi.'], ['Ana', 'Vou'], ['Eu', 'Certo.']]);
  live.close();
});

test('keeps older audio for a deferred whole-phrase correction after the preview skips ahead', async () => {
  const {live, worker, block, receive} = setup();
  receive('warmed');
  for (let i = 1; i <= 9; i++) block(i, 900);
  receive('done', [words([' Fechou?', 0.1, 0.54]), []]);
  for (let i = 10; i <= 20; i++) block(i, 900);
  const overlap = worker.requests.at(-1);
  assert.equal(overlap.live.fast, false);
  for (let i = 21; i <= 200; i++) block(i);
  assert.equal(live.getStatus().queuedSeconds, 36);
  receive('done', [words([' Fechou?', 0.1, 0.54]), []]);
  const correction = worker.requests.at(-1);
  assert.notEqual(correction, overlap);
  assert.equal(correction.remotePcm.size, 188800);
  assert.equal(new Int16Array(await correction.remotePcm.arrayBuffer())[0], 900);
  receive('done', [words([' Fechou?', 0.1, 0.54], [' Pode mandar.', 0.85, 1.52]), []]);
  assert.equal(live.getStatus().segments[0].text, 'Fechou? Pode mandar.');
  live.close();
});

test('replaces a whole short draft even when a ghost word is timed into its trailing silence', () => {
  const {live, worker, block, receive} = setup();
  receive('warmed');
  for (let i = 1; i <= 9; i++) block(i, i <= 2 ? 900 : 0);
  assert.equal(worker.requests.at(-1).live.fast, true);
  receive('done', [words([' Beleza.', 0.1, 0.46], [' Beleza.', 0.63, 0.92]), []]);
  assert.equal(live.getStatus().segments[0].text, 'Beleza. Beleza.');
  assert.equal(worker.requests.at(-1).live.fast, false);
  receive('done', [words([' Beleza.', 0.1, 0.46]), []]);
  assert.equal(live.getStatus().segments[0].text, 'Beleza.');
  assert.equal(live.getStatus().provisional, false);
  live.close();
});

test('services an older long phrase during continuous audio after it reaches the deferral limit', async () => {
  const {live, worker, block, receive} = setup();
  receive('warmed');
  let handled = 1;
  const corrections = [];
  for (let i = 1; i <= 220; i++) {
    block(i, i <= 20 ? 900 : i <= 26 ? 0 : 700);
    while (handled < worker.requests.length) {
      const job = worker.requests[handled++];
      if (!job.live.fast && job.pcm.size === 188800 &&
          new Int16Array(await job.pcm.slice(0, 2).arrayBuffer())[0] === 900) corrections.push(i / 4);
      receive('done');
    }
  }
  assert.deepEqual(corrections, [50]);
  live.close();
});

test('prioritizes the next visible draft, then fills the older whole phrase without losing the draft', () => {
  const {live, worker, block, receive} = setup();
  receive('warmed');
  for (let i = 1; i <= 9; i++) block(i, 900);
  receive('done', [words([' Beleza.', 0.1, 0.54]), []]);
  for (let i = 10; i <= 20; i++) block(i, 900);
  receive('done', [words([' Beleza.', 0.1, 0.54]), []]);
  const before = worker.requests.length;
  for (let i = 21; i <= 26; i++) block(i);
  assert.equal(worker.requests.length, before);
  for (let i = 27; i <= 35; i++) block(i, 750);
  assert.equal(worker.requests.at(-1).live.fast, true);
  receive('done', [words([' Não,', 0.24, 0.44], [' não.', 0.52, 0.78]), []]);
  assert.equal(worker.requests.at(-1).live.fast, false);
  assert.equal(worker.requests.at(-1).pcm.size, 188800);
  receive('done', [words([' Beleza.', 0.1, 0.54], [' Pode mandar.', 0.85, 1.52]), []]);
  assert.deepEqual(live.getStatus().segments.map(segment => segment.text), ['Beleza. Pode mandar.', 'Não, não.']);
  live.close();
});

test('allows a shorter pause when the Meet shows a different speaker', () => {
  const {live, worker, block, receive} = setup();
  const speakers = [
    {start: 0, end: 2.25, speakers: [{id: 'ana', name: 'Ana'}]},
    {start: 3, end: 20, speakers: [{id: 'bia', name: 'Bia'}]}
  ];
  receive('warmed');
  for (let i = 1; i <= 9; i++) block(i, 900, 0, speakers);
  receive('done', [words([' Beleza.', 0.1, 0.54]), []]);
  for (let i = 10; i <= 12; i++) block(i, 0, 0, speakers);
  for (let i = 13; i <= 22; i++) block(i, 750, 0, speakers);
  assert.equal(worker.requests.at(-1).live.fast, true);
  receive('done', [words([' Fechou.', 0.24, 0.7]), []]);
  assert.deepEqual(live.getStatus().segments.map(({name, text}) => [name, text]),
    [['Ana', 'Beleza.'], ['Bia', 'Fechou.']]);
  live.close();
});
