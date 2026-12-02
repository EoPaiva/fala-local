import {getSession, listSessions, readAudioTracks, updateSession} from './db.js';

function transcribe(data, signal) {
  signal.throwIfAborted();
  const worker = new Worker('transcribe.js', {type: 'module'});
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, {once: true});
    worker.onerror = event => reject(new Error(event.message || 'Falha no Turbo local.'));
    worker.onmessageerror = () => reject(new Error('Falha ao ler o resultado do Turbo.'));
    worker.onmessage = ({data: result}) => {
      if (result.type === 'done') resolve(result);
      if (result.type === 'error') reject(new Error(result.message));
    };
    worker.postMessage(data);
  }).finally(() => worker.terminate());
}

function retryDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, {once: true});
  });
}

export function createMeetingFinalizer(isBusy, onResult) {
  const queue = new Set();
  let active;
  let activeId;

  async function finalize(id, signal) {
    await navigator.locks.request('transcribe:' + id, {signal}, async () => {
      const session = await getSession(id);
      if (session?.status !== 'transcribing') return;
      const tracks = await readAudioTracks(id);
      let update;
      try {
        if (!tracks.pcm.size) throw new Error('Nenhum áudio foi capturado.');
        const result = await transcribe({...tracks, timeline: session.timeline, microphone: session.microphone,
          selfName: session.selfName, language: session.language}, signal);
        update = {status: 'transcribed', transcriptionError: '', segments: result.segments, transcriptionModel: result.model,
          turboBackend: result.backend};
      } catch (error) {
        if (signal.aborted) return;
        update = {status: 'ready', transcriptionError: error.message || 'Falha na transcrição. Você pode tentar de novo no histórico.'};
      }
      if (signal.aborted) return;
      await updateSession(id, row => row.status === 'transcribing' ? {...row, ...update} : row);
      onResult(id);
    });
  }

  async function run(id, signal) {
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      try { await finalize(id, signal); return; }
      catch (error) {
        signal.throwIfAborted();
        if (attempt < 2) await retryDelay(500 * (attempt + 1), signal);
        else {
          if (!await getSession(id)) return;
          await updateSession(id, row => row.status === 'transcribing' ? {...row, status: 'ready',
            transcriptionError: 'Não foi possível salvar a transcrição. Você pode tentar novamente no histórico.'} : row);
          onResult(id);
        }
      }
    }
  }

  function resume() {
    if (active || isBusy() || !queue.size) return;
    const [id] = queue;
    queue.delete(id);
    activeId = id;
    const controller = active = new AbortController();
    run(id, controller.signal).catch(error => {
      if (!controller.signal.aborted) console.error('Transcrição da reunião:', error);
    }).finally(() => {
      if (controller.signal.aborted) queue.add(id);
      active = undefined;
      activeId = undefined;
      resume();
    });
  }

  return {
    enqueue(id) { queue.add(id); resume(); },
    hasWork: () => Boolean(active || queue.size),
    includes: id => activeId === id || queue.has(id),
    pause() { active?.abort(); },
    resume,
    async restore() {
      for (const row of (await listSessions()).reverse()) {
        if (row.status === 'transcribing') queue.add(row.id);
      }
      resume();
    }
  };
}
