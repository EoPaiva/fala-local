const get = id => document.getElementById(id);
const input = get('input-device');
const output = get('output-device');
const authorize = get('authorize-device');
const save = get('save-devices');
const status = get('device-status');
const supportOutput = typeof AudioContext.prototype.setSinkId === 'function';
const embedded = window.top !== window;
if (embedded) document.body.classList.add('embedded');
let available = [];

function showDevices(select, kind, value) {
  const devices = available.filter(device => device.kind === kind && device.deviceId && device.deviceId !== 'default');
  const options = devices.map((device, index) => new Option(device.label || `Dispositivo ${index + 1}`, device.deviceId));
  if (value && !devices.some(device => device.deviceId === value)) {
    options.push(new Option('Dispositivo salvo (indisponível)', value));
  }
  select.replaceChildren(new Option('Padrão do sistema', ''), ...options);
  select.value = value || '';
}

async function refresh(inputValue = input.value, outputValue = output.value) {
  const permission = await navigator.permissions.query({name: 'microphone'}).catch(() => null);
  authorize.hidden = permission?.state === 'granted';
  get('permission-hint').hidden = authorize.hidden;
  available = await navigator.mediaDevices.enumerateDevices();
  showDevices(input, 'audioinput', inputValue);
  showDevices(output, 'audiooutput', outputValue);
  output.disabled = !supportOutput;
  if (!supportOutput) status.textContent = 'A saída será o dispositivo padrão do sistema neste navegador.';
}

function selectedIsAvailable(select, kind) {
  return !select.value || available.some(device => device.kind === kind && device.deviceId === select.value);
}

authorize.addEventListener('click', async event => {
  if (!event.isTrusted) return;
  authorize.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({audio: true, video: false});
    stream.getTracks().forEach(track => track.stop());
    await refresh();
    status.textContent = 'Microfone autorizado. Escolha os dispositivos e salve.';
  } catch {
    status.textContent = 'O Chrome não concedeu acesso ao microfone.';
  } finally {
    authorize.disabled = false;
  }
});

get('audio-settings').addEventListener('submit', async event => {
  event.preventDefault();
  if (!event.isTrusted) return;
  if (!selectedIsAvailable(input, 'audioinput') || supportOutput && !selectedIsAvailable(output, 'audiooutput')) {
    status.textContent = 'Um dos dispositivos escolhidos está indisponível. Escolha um dispositivo conectado ou o padrão do sistema.';
    return;
  }
  save.disabled = true;
  try {
    await chrome.storage.local.set({inputDevice: input.value, outputDevice: supportOutput ? output.value : ''});
    status.textContent = 'Dispositivos salvos para a próxima gravação.';
  } catch {
    status.textContent = 'Não foi possível salvar os dispositivos.';
  } finally {
    save.disabled = false;
  }
});

function renderError() {
  status.textContent = 'Não foi possível listar os dispositivos de áudio.';
}

navigator.mediaDevices?.addEventListener('devicechange', () => refresh().catch(renderError));
const stored = await chrome.storage.local.get(['inputDevice', 'outputDevice']);
await refresh(stored.inputDevice || '', stored.outputDevice || '').catch(renderError);
