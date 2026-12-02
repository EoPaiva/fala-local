(() => {
  const tile = '[data-participant-id]';
  // Meet does not expose these indicators as a public interface.
  const speaking = '[data-is-speaking="true"],[data-speaking="true"],.BlxGDf,.Oaajhc,.HX2H7,.wEsLMd,.OgVli';
  const micControl = 'button[data-is-muted], [role="button"][data-is-muted]';
  const documentToken = crypto.randomUUID();
  const presentationIcons = new Set(['zoom_in', 'zoom_out', 'open_in_full', 'stylus_laser_pointer']);
  const microphoneIcons = new Set(['mic', 'mic_none', 'mic_off']);
  let observer;
  let polling;
  let scheduled;
  let lastPacket = 0;
  let lastPayload = '';
  let lastControls = '';
  let mutePendingUntil = 0;
  let leaving = false;

  const nowMs = () => performance.timeOrigin + performance.now();

  function visuallyPresent(node, boundary) {
    if (!node?.getClientRects().length) return false;
    for (let element = node; element && element !== boundary; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (style.visibility === 'hidden' || style.visibility === 'collapse' ||
          style.display === 'none' || Number(style.opacity) === 0) return false;
    }
    return true;
  }

  function visible(node) {
    if (!node?.getClientRects().length || node.closest('[aria-hidden="true"]')) return false;
    const style = getComputedStyle(node);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
  }

  function owned(root, selector) {
    return [...root.querySelectorAll(selector)].filter(node => node.closest(tile) === root);
  }

  function microphoneButton(node) {
    if (!node?.matches(micControl) || !visible(node) || node.closest(tile)) return false;
    const label = node.getAttribute('aria-label') || '';
    if (/microfone|microphone/i.test(label)) return true;
    return [...node.querySelectorAll('i,span')].some(icon => microphoneIcons.has(icon.textContent.trim()));
  }

  function micState() {
    for (const node of document.querySelectorAll(micControl)) {
      if (!microphoneButton(node)) continue;
      const muted = node.getAttribute('data-is-muted');
      if (muted === 'true' || muted === 'false') return muted === 'false';
    }
    return null;
  }

  function leaveButton(node) {
    if (!node?.hasAttribute('aria-label') || !visible(node) || node.closest(tile)) return false;
    const label = node.getAttribute('aria-label').trim();
    if (/^(leave (?:call|meeting)|hang up|sair da (?:chamada|reunião)|encerrar (?:a )?chamada)\b/i.test(label)) return true;
    return [...node.querySelectorAll('i,span.google-symbols,span[class*="material"]')]
      .some(icon => icon.textContent.trim() === 'call_end');
  }

  function inCall() {
    return [...document.querySelectorAll('button[aria-label], [role="button"][aria-label]')].some(leaveButton);
  }

  function readControls() {
    if (leaving || !inCall()) return {inCall: false, micOn: null, left: leaving};
    const micOn = micState();
    if (micOn === false) mutePendingUntil = 0;
    return {inCall: true, micOn: nowMs() < mutePendingUntil ? false : micOn, left: false};
  }

  function read() {
    const controls = readControls();
    if (!controls.inCall) return {...controls, self: null, active: []};
    const names = new Map();
    const active = new Set();
    const ignored = new Set();
    let self = null;
    for (const root of document.querySelectorAll(tile)) {
      const id = root.getAttribute('data-participant-id');
      if (!id || root.closest('[aria-hidden="true"]') || !visuallyPresent(root)) continue;
      const selfMarker = root.matches('[data-self-name]') ? root : owned(root, '[data-self-name]')[0];
      const selfName = selfMarker?.getAttribute('data-self-name')?.trim();
      if (selfMarker) self = {id, name: selfName || 'Você'};
      const explicitName = root.getAttribute('data-participant-name') ||
        owned(root, '[data-participant-name]')[0]?.getAttribute('data-participant-name');
      const displayName = owned(root, 'span.notranslate').find(visible)?.textContent;
      const name = (explicitName || selfName || displayName || '').trim().slice(0, 120);
      const icons = owned(root, 'i,span[class*="material"],span.google-symbols').map(icon => icon.textContent.trim());
      if (icons.some(icon => presentationIcons.has(icon)) && !icons.some(icon => microphoneIcons.has(icon))) {
        ignored.add(id);
        continue;
      }
      if (name) names.set(id, {id, name});
      // The marker itself can be aria-hidden as decoration.
      if (root.matches(speaking) || owned(root, speaking).some(marker => visuallyPresent(marker, root))) active.add(id);
    }
    return {
      ...controls,
      self,
      participants: [...names.values()].filter(item => item.id !== self?.id).map(item => item.name),
      active: [...active].filter(id => id !== self?.id && !ignored.has(id))
        .map(id => names.get(id) || {id, name: ''})
    };
  }

  function send(type, snapshot, at) {
    chrome.runtime.sendMessage({target: 'recorder', type, at, documentToken, ...snapshot})
      .then(result => { if (!result?.recording) release(); }).catch(release);
  }

  function controlsChanged() {
    const controls = readControls();
    const key = JSON.stringify(controls);
    if (key !== lastControls) {
      lastControls = key;
      send('controls', controls, nowMs());
    }
  }

  function controlClick(event) {
    if (!event.isTrusted) return;
    const button = event.target.closest?.('button, [role="button"]');
    if (leaveButton(button)) leaving = true;
    else if (microphoneButton(button) && button.getAttribute('data-is-muted') === 'false') mutePendingUntil = nowMs() + 450;
    else return;
    controlsChanged();
  }

  function tick() {
    const now = nowMs();
    const snapshot = read();
    lastControls = JSON.stringify({inCall: snapshot.inCall, micOn: snapshot.micOn, left: snapshot.left});
    const payload = JSON.stringify(snapshot);
    if (payload === lastPayload && now - lastPacket < 300) return;
    lastPayload = payload;
    lastPacket = now;
    send('signals', snapshot, now);
  }

  function release() {
    observer?.disconnect();
    observer = undefined;
    clearInterval(polling);
    clearTimeout(scheduled);
    scheduled = undefined;
    document.removeEventListener('click', controlClick, true);
  }

  function observe() {
    release();
    lastPayload = '';
    lastControls = '';
    mutePendingUntil = 0;
    leaving = false;
    document.addEventListener('click', controlClick, true);
    observer = new MutationObserver(mutations => {
      if (mutations.some(record => record.attributeName === 'data-is-muted' ||
        (record.attributeName === 'aria-label' && record.target.matches('button, [role="button"]')))) controlsChanged();
      if (scheduled !== undefined) return;
      scheduled = setTimeout(() => { scheduled = undefined; tick(); }, 65);
    });
    observer.observe(document.documentElement, {subtree: true, childList: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-label', 'aria-hidden', 'data-participant-id',
        'data-speaking', 'data-is-speaking', 'data-is-muted', 'data-self-name', 'data-participant-name']});
    polling = setInterval(tick, 200);
    tick();
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.target !== 'meet' || sender.id !== chrome.runtime.id || sender.tab) return;
    if (message.type === 'ready') {
      const snapshot = read();
      const title = document.title.replace(/^Meet\s*[-–—]\s*/i, '').trim();
      reply({ready: snapshot.inCall, documentToken, participants: snapshot.participants || [],
        title: /^(?:Google Meet|Meet|[a-z]{3}-[a-z]{4}-[a-z]{3})$/i.test(title) ? '' : title.slice(0, 160)});
    } else if (message.type === 'observe') {
      const ok = message.documentToken === documentToken &&
        location.href.split(/[?#]/)[0] === message.tabUrl?.split(/[?#]/)[0] && inCall();
      if (ok) observe();
      reply({ok});
    } else if (message.type === 'release') {
      release();
      reply({ok: true});
    } else if (message.type === 'check-auto') {
      checkAuto?.();
      reply({ok: true});
    }
  });
  const checkAuto = globalThis.attachFalaLocalSidebar?.(inCall);
})();
