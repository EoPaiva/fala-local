(() => {
  const MEET_ORIGIN = 'https://meet.google.com';
  const NOTICE = 'Esta reunião está sendo transcrita pelo Fala Local neste dispositivo.';
  const PANEL_LABELS = new Set([
    'in-call messages', 'chat with everyone', 'meeting chat',
    'mensagens na chamada', 'mensagens da chamada', 'mensagens durante a chamada',
    'chat com todos', 'chat da reunião', 'bate-papo da reunião',
  ]);
  const COMPOSE_LABELS = new Set([
    'send a message to everyone', 'send a message', 'type a message',
    'enviar uma mensagem para todos', 'envie uma mensagem para todos',
    'enviar uma mensagem', 'digite uma mensagem',
  ]);
  const SEND_LABELS = new Set(['send', 'send message', 'enviar', 'enviar mensagem']);
  const CHAT_LIST = '.z38b6, [data-chat-message-list], [data-chat-messages]';
  const MESSAGE_BODY = '.oIy2qc, div[jsname="dTKtvb"], [data-chat-message-text], [data-message-text]';
  const AUTHOR = '[data-sender-name], [data-message-author], [data-chat-message-author]';
  const PANEL = 'aside, [role="complementary"], [role="dialog"], [role="region"], [role="tabpanel"], [data-chat-panel]';
  const CHAT_STRUCTURE = `${CHAT_LIST}, ${PANEL}`;
  const SETTLE_MS = 500;
  const EPOCH_MS = /^\d{13}$/;
  const EPOCH_SECONDS = /^\d{10}$/;
  const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;

  function clean(value, limit) {
    return String(value || '').trim().slice(0, limit);
  }

  function named(node, names, includeText = false) {
    const references = (node.getAttribute('aria-labelledby') || '').split(/\s+/);
    const related = references.map(id => document.getElementById(id)?.innerText || '').join(' ');
    const labels = [related, node.getAttribute('aria-label'), node.getAttribute('placeholder'), node.getAttribute('title')];
    if (includeText) labels.push(node.innerText);
    const firstLabel = labels.find(label => clean(label, 200));
    return names.has(clean(firstLabel, 200).toLocaleLowerCase());
  }

  function visible(node) {
    if (!node?.isConnected || !node.getClientRects().length) return false;
    if (node.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const { visibility } = getComputedStyle(node);
    if (visibility !== 'visible') return false;
    for (let current = node; current; current = current.parentElement) {
      if (getComputedStyle(current).opacity === '0') return false;
    }
    return true;
  }

  function chatPanels() {
    return [...document.querySelectorAll(PANEL)].filter(node => {
      if (!visible(node)) return false;
      if (named(node, PANEL_LABELS)) return true;
      const headers = node.querySelectorAll('h1, h2, h3, [role="heading"]');
      return [...headers].some(header => visible(header) && PANEL_LABELS.has(clean(header.innerText, 200).toLocaleLowerCase()));
    });
  }

  function findChatLists(panels) {
    const lists = new Set([...document.querySelectorAll(CHAT_LIST)].filter(visible));
    for (const panel of panels) {
      const logs = [...panel.querySelectorAll('[role="log"]')].filter(visible);
      const candidates = logs.length ? logs : [panel];
      for (const candidate of candidates) {
        if ([...lists].some(list => list.contains(candidate) || candidate.contains(list))) continue;
        lists.add(candidate);
      }
    }
    return [...lists].filter(list => ![...lists].some(other => other !== list && list.contains(other)));
  }

  function containsChatStructure(node) {
    return node.nodeType === Node.ELEMENT_NODE && (node.matches(CHAT_STRUCTURE) || node.querySelector(CHAT_STRUCTURE));
  }

  function parseTimestamp(value) {
    if (EPOCH_MS.test(value)) return Number(value);
    if (EPOCH_SECONDS.test(value)) return Number(value) * 1000;
    if (ISO_TIMESTAMP.test(value)) {
      const timestamp = Date.parse(value);
      if (Number.isFinite(timestamp)) return timestamp;
    }
    return null;
  }

  function readMessages(list) {
    const messages = [];
    const bodies = list.querySelectorAll(MESSAGE_BODY);
    for (const body of bodies) {
      if (!visible(body) || body.parentElement?.closest(MESSAGE_BODY)) continue;
      const pending = body.closest('[data-pending="true"]');
      if (pending && list.contains(pending)) continue;
      let row = body.closest('[data-message-id], [data-chat-message-id]');
      if (!row || row === list || !list.contains(row)) {
        row = body.closest('[data-sender-name]');
        if (row === list || !list.contains(row)) continue;
      }
      const sender = body.closest('[data-sender-name]');
      const author = row.querySelector(AUTHOR);
      const name = clean(row.getAttribute('data-sender-name') || row.getAttribute('data-message-author') ||
        (sender && list.contains(sender) && sender !== list && sender.getAttribute('data-sender-name')) ||
        (visible(author) && (author.getAttribute('data-sender-name') || author.innerText)), 120);
      const text = clean(body.innerText, 4000);
      if (!name || !text) continue;
      const id = clean(row.getAttribute('data-message-id') || row.getAttribute('data-chat-message-id'), 250);
      let timestamp = body.getAttribute('data-message-timestamp');
      if (!timestamp && id) {
        timestamp = row.getAttribute('data-message-timestamp') || row.getAttribute('data-timestamp') ||
          row.querySelector('time[datetime]')?.getAttribute('datetime');
      }
      messages.push({ id, body, name, text, timestamp: parseTimestamp(timestamp) });
    }
    return messages;
  }

  function findComposer(panels) {
    if (panels.length !== 1) return null;
    const panel = panels[0];
    const inputs = [...panel.querySelectorAll('textarea, input, [contenteditable="true"], [role="textbox"]')].filter(visible);
    if (inputs.length !== 1) return null;
    const input = inputs[0];
    if (!(input instanceof HTMLTextAreaElement) || !named(input, COMPOSE_LABELS) || input.disabled || input.readOnly) return null;
    if (input.closest('[aria-disabled="true"]')) return null;
    const buttons = [...panel.querySelectorAll('button, [role="button"]')].filter(button => visible(button) && named(button, SEND_LABELS, true));
    return buttons.length === 1 ? { input, button: buttons[0] } : null;
  }

  function setComposeValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: value ? 'insertText' : 'deleteContentBackward', data: value || null }));
  }

  globalThis.createFalaMeetChat = () => {
    let dispose;

    function stop() {
      const cleanup = dispose;
      dispose = null;
      cleanup?.();
    }

    function start({ saveChat, notifyParticipants, onMessage, onNotice, startedAt } = {}) {
      if (dispose || location.origin !== MEET_ORIGIN || !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/i.test(location.pathname)) return;
      const collect = saveChat === true && typeof onMessage === 'function';
      const notify = notifyParticipants === true;
      if (!collect && !notify) return;

      const room = location.pathname;
      const beganAt = Number.isFinite(startedAt) ? startedAt : Date.now();
      const seenIds = new Set();
      const seenNodes = new WeakSet();
      let lists = new Map();
      let active = true;
      let noticeHandled = !notify;
      let draft = null;
      let scanTimer;
      let noticeTimer;

      function restoreDraft() {
        const input = draft;
        draft = null;
        if (input?.value === NOTICE) setComposeValue(input, '');
      }

      function manualNotice() {
        restoreDraft();
        if (typeof onNotice === 'function' && active && location.pathname === room) onNotice(NOTICE);
      }

      function tryNotice(panels) {
        if (noticeHandled) return;
        noticeHandled = true;
        const composer = findComposer(panels);
        if (!composer || composer.input.value !== '' || document.activeElement === composer.input) {
          manualNotice();
          return;
        }
        draft = composer.input;
        setComposeValue(draft, NOTICE);
        noticeTimer = setTimeout(() => {
          const current = active && location.pathname === room ? findComposer(chatPanels()) : null;
          if (!current || current.input !== draft || current.button !== composer.button ||
            draft.value !== NOTICE || current.button.matches(':disabled, [aria-disabled="true"]')) {
            manualNotice();
            return;
          }
          draft = null;
          // A synthetic click asks the visible Meet control to submit. Delivery is controlled by Meet.
          current.button.click();
        }, 50);
      }

      function scan() {
        scanTimer = undefined;
        if (!active) return;
        if (location.pathname !== room) {
          stop();
          return;
        }
        const panels = chatPanels();
        if (collect) {
          const now = Date.now();
          const currentLists = new Map();
          for (const list of findChatLists(panels)) {
            const messages = readMessages(list);
            const previous = lists.get(list);
            const anchorIndex = previous?.tail ? messages.findIndex(message => (message.id || message.body) === previous.tail) : -1;
            const canAppend = anchorIndex >= 0 || (previous && !previous.tail && now - previous.openedAt >= SETTLE_MS);
            const lastMessage = messages.at(-1);
            currentLists.set(list, { tail: lastMessage?.id || lastMessage?.body, openedAt: previous?.openedAt ?? now });
            for (const [index, message] of messages.entries()) {
              if (!active) return;
              const sentDuringRecording = message.timestamp !== null && message.timestamp >= beganAt && message.timestamp <= now;
              const observedAppend = message.timestamp === null && canAppend && index > anchorIndex;
              if (!sentDuringRecording && !observedAppend) continue;
              if (message.id ? seenIds.has(message.id) : seenNodes.has(message.body)) continue;
              if (message.id) {
                if (seenIds.size >= 5000) continue;
                seenIds.add(message.id);
              } else {
                seenNodes.add(message.body);
              }
              onMessage({ name: message.name, text: message.text, at: Math.max(0, ((message.timestamp ?? now) - beganAt) / 1000) });
            }
          }
          lists = currentLists;
        }
        if (active) tryNotice(panels);
      }

      function appliesToChat(record) {
        const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
        if (!target) return false;
        if (target.closest(CHAT_STRUCTURE)) return true;
        if (record.type === 'attributes') {
          return [...lists.keys()].some(list => target.contains(list)) || containsChatStructure(target);
        }
        return [...record.addedNodes, ...record.removedNodes].some(containsChatStructure);
      }

      const observer = collect ? new MutationObserver(records => {
        if (scanTimer === undefined && (location.pathname !== room || records.some(appliesToChat))) {
          scanTimer = setTimeout(scan, 100);
        }
      }) : null;
      observer?.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['aria-hidden', 'aria-label', 'aria-labelledby', 'class', 'data-chat-message-id', 'data-message-id',
          'data-message-timestamp', 'data-pending', 'data-sender-name', 'data-timestamp', 'datetime', 'hidden', 'inert', 'role', 'style'],
      });
      dispose = () => {
        active = false;
        observer?.disconnect();
        clearTimeout(scanTimer);
        clearTimeout(noticeTimer);
        restoreDraft();
      };
      scan();
    }

    return { start, stop };
  };
})();
