const SAMPLE_RATE = 16000;
const AUDIO_BLOCK_SAMPLES = SAMPLE_RATE * 4;
export {SAMPLE_RATE, AUDIO_BLOCK_SAMPLES};

const opened = new Promise((resolve, reject) => {
  const request = indexedDB.open('fala-local', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('sessions', {keyPath: 'id'});
    request.result.createObjectStore('audio', {keyPath: ['id', 'index']});
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transaction(storeNames, mode, handler) {
  const db = await opened;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error('O armazenamento local foi interrompido.'));
    try {
      handler(tx, value => { result = value; });
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

const sessionStore = tx => tx.objectStore('sessions');
const audioStore = tx => tx.objectStore('audio');
const audioKeys = id => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export function saveSession(session) {
  return transaction('sessions', 'readwrite', tx => sessionStore(tx).put(session));
}

export function updateSession(id, change) {
  return transaction('sessions', 'readwrite', (tx, complete) => {
    const store = sessionStore(tx);
    const request = store.get(id);
    request.onsuccess = () => {
      try {
        if (!request.result) throw new Error('Reunião não encontrada.');
        const updated = change(request.result);
        store.put(updated);
        complete(updated);
      } catch {
        tx.abort();
      }
    };
  });
}

export function getSession(id) {
  return transaction('sessions', 'readonly', (tx, complete) => {
    const request = sessionStore(tx).get(id);
    request.onsuccess = () => complete(request.result);
  });
}

export function listSessions() {
  return transaction('sessions', 'readonly', (tx, complete) => {
    const request = sessionStore(tx).getAll();
    request.onsuccess = () => complete(request.result.sort((a, b) => b.createdAt - a.createdAt));
  });
}

export function storeBlock(id, index, remote, local, samples, timeline, microphone) {
  return transaction(['sessions', 'audio'], 'readwrite', tx => {
    audioStore(tx).put({id, index, remote: new Blob([remote]), local: local ? new Blob([local]) : null});
    const store = sessionStore(tx);
    const request = store.get(id);
    request.onsuccess = () => {
      if (!request.result) return tx.abort();
      store.put({...request.result, samples, timeline, microphone});
    };
  });
}

export async function readRecordingWindow(id, from, to) {
  const first = Math.floor(from / AUDIO_BLOCK_SAMPLES);
  const last = Math.floor((to - 1) / AUDIO_BLOCK_SAMPLES);
  const blocks = await transaction('audio', 'readonly', (tx, complete) => {
    const request = audioStore(tx).getAll(IDBKeyRange.bound([id, first], [id, last]));
    request.onsuccess = () => complete(request.result);
  });
  if (blocks.length !== last - first + 1 || blocks.some((block, i) => block.index !== first + i)) {
    throw new Error('O áudio da janela ao vivo ainda não está disponível.');
  }

  const slice = track => new Blob(blocks.map(block => {
    const start = block.index * AUDIO_BLOCK_SAMPLES;
    return block[track].slice(2 * Math.max(0, from - start), 2 * (to - start));
  }));
  const remotePcm = slice('remote');
  const localPcm = blocks.every(block => block.local) ? slice('local') : null;
  if (remotePcm.size !== 2 * (to - from) || (localPcm && localPcm.size !== remotePcm.size)) {
    throw new Error('A janela de áudio ao vivo está incompleta.');
  }
  return {pcm: remotePcm, remotePcm, localPcm};
}

export function removeSession(id) {
  return transaction(['sessions', 'audio'], 'readwrite', tx => {
    sessionStore(tx).delete(id);
    audioStore(tx).delete(audioKeys(id));
  });
}

async function mixBlock(remote, local) {
  if (!local) return remote;
  const buffers = await Promise.all([remote.arrayBuffer(), local.arrayBuffer()]);
  const [combined, microphone] = buffers.map(buffer => new Int16Array(buffer));
  // Preserve either source at zero overlap. For same-sign peaks, soft-sum
  // towards the PCM limit instead of clipping a direct sum at the limit.
  for (let i = 0; i < combined.length; i++) {
    const tab = combined[i];
    const mic = microphone[i];
    let reduction = 0;
    if (tab > 0 && mic > 0) reduction = tab * mic / 32767;
    if (tab < 0 && mic < 0) reduction = -tab * mic / 32768;
    combined[i] = Math.round(tab + mic - reduction);
  }
  return combined;
}

export async function readAudioTracks(id) {
  const blocks = await transaction('audio', 'readonly', (tx, complete) => {
    const request = audioStore(tx).getAll(audioKeys(id));
    request.onsuccess = () => complete(request.result);
  });
  if (!blocks[0]?.remote) {
    return {pcm: new Blob(blocks.map(block => block.pcm)), remotePcm: null, localPcm: null};
  }
  const remotePcm = new Blob(blocks.map(block => block.remote));
  if (!blocks[0].local) return {pcm: remotePcm, remotePcm, localPcm: null};
  const localPcm = new Blob(blocks.map(block => block.local));
  const mixed = [];
  for (const block of blocks) mixed.push(await mixBlock(block.remote, block.local));
  return {pcm: new Blob(mixed), remotePcm, localPcm};
}

export async function readAudio(id) {
  return (await readAudioTracks(id)).pcm;
}

export function asWav(pcm) {
  const header = new DataView(new ArrayBuffer(44));
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i++) header.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  header.setUint32(4, 36 + pcm.size, true);
  ascii(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, SAMPLE_RATE, true);
  header.setUint32(28, SAMPLE_RATE * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  ascii(36, 'data');
  header.setUint32(40, pcm.size, true);
  return new Blob([header.buffer, pcm], {type: 'audio/wav'});
}
