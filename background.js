const page = chrome.runtime.getURL('recorder.html');
const review = chrome.runtime.getURL('review.html');
const meet = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?(?:[?#].*)?$/i;
let opening;
let startAttempt;

function sameRoom(a, b) {
  return a.split(/[?#]/)[0] === b.split(/[?#]/)[0];
}

async function recorderExists() {
  const contexts = await chrome.runtime.getContexts({contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [page]});
  return contexts.length > 0;
}

async function ensureRecorder() {
  if (await recorderExists()) return;
  opening ??= chrome.offscreen.createDocument({
    url: 'recorder.html',
    reasons: ['USER_MEDIA', 'WORKERS'],
    justification: 'Carregar o modelo local e gravar o áudio de uma reunião iniciada pelo usuário.'
  }).finally(() => { opening = undefined; });
  await opening;
}

function toRecorder(type, data = {}) {
  return chrome.runtime.sendMessage({target: 'recorder', type, ...data});
}

async function finish(tabId) {
  if (!await recorderExists()) return {};
  return await toRecorder('stop', {tabId});
}

async function startMeeting(tabId, tabUrl, documentId) {
  if (startAttempt) throw new Error('Início da gravação em andamento.');
  const attempt = startAttempt = {tabId, tabUrl, cancelled: false};
  const destination = {documentId};
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url || !sameRoom(tab.url, tabUrl)) return {};
    const ready = await chrome.tabs.sendMessage(tabId, {target: 'meet', type: 'ready'}, destination);
    if (!ready?.ready || attempt.cancelled) return {};
    if (await recorderExists() && (await toRecorder('status'))?.recording) {
      throw new Error('Já existe uma reunião em gravação.');
    }
    await ensureRecorder();
    await toRecorder('warm-turbo');
    const mic = await toRecorder('microphone-permission');
    if (!mic?.granted) return {needsMicrophone: true};
    const devices = await chrome.storage.local.get(['inputDevice', 'outputDevice']);
    if (attempt.cancelled) return {};
    let streamId;
    try { streamId = await chrome.tabCapture.getMediaStreamId({targetTabId: tabId}); }
    catch { return {needsTabPermission: true}; }
    if (attempt.cancelled) return {};
    const stillHere = await chrome.tabs.sendMessage(tabId, {target: 'meet', type: 'ready'}, destination);
    if (!stillHere?.ready || stillHere.documentToken !== ready.documentToken || attempt.cancelled) return {};
    const result = await toRecorder('start', {
      tabId, tabUrl, documentId, streamId, includeMic: true, documentToken: ready.documentToken,
      inputDevice: typeof devices.inputDevice === 'string' ? devices.inputDevice : '',
      outputDevice: typeof devices.outputDevice === 'string' ? devices.outputDevice : ''
    });
    if (result?.id) {
      try {
        const answer = await chrome.tabs.sendMessage(tabId, {
          target: 'meet', type: 'observe', documentToken: ready.documentToken, tabUrl
        }, destination);
        if (attempt.cancelled || !answer?.ok) throw new Error();
      } catch {
        await finish(tabId);
        return {};
      }
    }
    return result;
  } finally {
    startAttempt = undefined;
  }
}

function checkAutomaticStart(tabId) {
  return chrome.tabs.sendMessage(tabId, {target: 'meet', type: 'check-auto'}, {frameId: 0}).catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const tabId = sender.tab?.id;
  if (message?.target !== 'meet-sidebar' || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !Number.isInteger(tabId) || !sender.documentId || !meet.test(sender.url || '')) return;
  (async () => {
    if (message.type === 'start' && sender.documentId) return startMeeting(tabId, sender.url, sender.documentId);
    if (message.type === 'warm-turbo') {
      await ensureRecorder();
      return toRecorder('warm-turbo');
    }
    if (!['state', 'finish'].includes(message.type)) return {};
    const state = await recorderExists() ? await toRecorder('status') : {};
    if (state?.tabId !== tabId || state.documentId !== sender.documentId ||
        !state.recording || !sameRoom(sender.url, state.tabUrl || '')) return {};
    if (message.type === 'finish') return await finish(tabId);
    return {recording: true, stopping: Boolean(state.stopping), live: state.live};
  })().then(reply, error => reply({error: error.message || 'Não foi possível atualizar a barra.'}));
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.target !== 'background') return;
  const reviewStatus = message.type === 'status' && sender.url?.split('#')[0] === review;
  if (!reviewStatus) return;
  recorderExists().then(exists => exists ? toRecorder('status') : {})
    .then(reply, error => reply({error: error.message}));
  return true;
});

chrome.action.onClicked.addListener(tab => {
  if (meet.test(tab.url || '')) checkAutomaticStart(tab.id);
  else chrome.tabs.create({url: review, windowId: tab.windowId}).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.target !== 'background' || message.type !== 'changed' ||
      sender.url !== page || sender.tab) return;
  const active = message.recording ? 'REC' : '';
  chrome.action.setBadgeText({text: active}).catch(() => {});
  if (active) chrome.action.setBadgeBackgroundColor({color: '#a32942'}).catch(() => {});
  if (!active && Number.isInteger(message.tabId)) {
    chrome.tabs.sendMessage(message.tabId, {target: 'meet', type: 'release'}).catch(() => {});
  }
  if (message.completedId) chrome.tabs.create({url: review + '#' + message.completedId}).catch(() => {});
});

chrome.tabs.onActivated.addListener(({tabId}) => { checkAutomaticStart(tabId); });

chrome.tabs.onRemoved.addListener(tabId => {
  if (startAttempt?.tabId === tabId) startAttempt.cancelled = true;
  finish(tabId).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (startAttempt?.tabId === tabId && (changes.status === 'loading' ||
    (changes.url && startAttempt.tabUrl && !sameRoom(changes.url, startAttempt.tabUrl)))) {
    startAttempt.cancelled = true;
  }
  if (changes.status === 'loading') {
    finish(tabId).catch(() => {});
    return;
  }
  if (!changes.url) return;
  (async () => {
    if (!await recorderExists()) return;
    const status = await toRecorder('status');
    if (status.tabId === tabId && !sameRoom(changes.url, status.tabUrl)) await finish(tabId);
  })().catch(() => {});
});
