export function createTurboEngine(preference = 'auto', onProgress = () => {}) {
  let backend = preference === 'auto' ? 'webgpu' : preference;
  let worker;

  function close() {
    worker?.terminate();
    worker = undefined;
  }

  async function request(data) {
    // A fresh child keeps a failed WebGPU session isolated from the CPU retry.
    worker ??= new Worker(new URL('./turbo-inference.js', import.meta.url), {type: 'module'});
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('O motor Turbo local excedeu o tempo de resposta.')),
        backend === 'webgpu' ? 150_000 : 300_000);
      worker.onmessage = ({data: response}) => {
        if (response.type === 'progress') onProgress(response);
        else if (response.type === 'result') { clearTimeout(timer); resolve({...response, backend}); }
        else if (response.type === 'error') { clearTimeout(timer); reject(new Error(response.message)); }
      };
      worker.onerror = event => {
        event.preventDefault();
        clearTimeout(timer);
        reject(new Error(event.message || 'Falha ao abrir o motor Turbo local.'));
      };
      worker.onmessageerror = () => {
        clearTimeout(timer);
        reject(new Error('Falha ao ler o resultado do Turbo.'));
      };
      try {
        const audio = data.audio?.slice();
        worker.postMessage({...data, audio, backend}, audio ? [audio.buffer] : []);
      } catch (error) {
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  async function run(data) {
    try {
      return await request(data);
    } catch (error) {
      close();
      if (preference !== 'auto' || backend !== 'webgpu') throw error;
      backend = 'wasm';
      onProgress({type: 'progress', backend, stage: 'loading',
        text: 'WebGPU indisponível. Carregando o Turbo no processador…'});
      try { return await request(data); }
      catch (retryError) { close(); throw retryError; }
    }
  }

  return {
    warm: ({prime = false} = {}) => run({warm: true, prime}),
    decode: (audio, {short = false, fast = false, language = 'pt'} = {}) => run({audio, short, fast, language}),
    close
  };
}
