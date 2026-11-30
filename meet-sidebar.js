(() => {
  const meetingPath = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/i;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial; position: fixed; z-index: 2147483000; top: 70px; right: 14px; }
    :host([hidden]), [hidden] { display: none !important; }
    aside, button { box-sizing: border-box; font: 14px/1.4 system-ui, sans-serif; }
    aside { width: min(272px, calc(100vw - 28px)); max-height: calc(100vh - 84px); overflow-y: auto;
      border-radius: 16px; border: 1px solid #353535;
      padding: 13px; background: #080808; color: #fff; box-shadow: 0 12px 44px #0009; }
    .header { display: flex; align-items: center; gap: 10px; padding-bottom: 10px; }
    strong { flex: 1; font-size: 15px; }
    .mark { flex: 0 0 28px; height: 28px; border: 1px solid #3d3d3d; border-radius: 50%;
      display: inline-flex; align-items: center; justify-content: center; gap: 2px; }
    .mark i { width: 2px; height: 10px; border-radius: 2px; background: #fff; }
    .mark i:nth-child(2) { height: 16px; }
    .mark i:nth-child(3) { height: 12px; }
    p { color: #bbb; margin: 0 0 10px; font-size: 12px; }
    button { cursor: pointer; color: #fff; background: #151515; border: 1px solid #424242;
      border-radius: 8px; padding: 7px 10px; }
    button:hover { background: #2c2c2c; }
    button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    button:disabled { cursor: default; opacity: .55; }
    .primary { width: 100%; background: #fff; color: #111; border-color: #fff; font-weight: 680; }
    .primary:hover { background: #ddd; }
    .tools { margin: 8px 0; }
    .inline-audio { width: 100%; height: min(350px, 48vh); border: 0; background: #080808; }
    .toggle { border-radius: 999px; background: #080808; padding: 7px 11px; font-weight: 670; }
    .live-preview { border-top: 1px solid #353535; margin-top: 8px; padding-top: 9px; }
    @media (max-height: 420px) {
      aside { display: flex; flex-direction: column; }
      .header { order: -2; }
      .live-preview { order: -1; margin-top: 0; padding: 0 0 6px; border: 0; }
    }
    .live-preview h2 { font-size: 13px; margin: 0 0 4px; }
    .live-preview p { margin-bottom: 6px; }
    .live-scroll { max-height: min(37vh, 230px); overflow-y: auto; scrollbar-color: #333 transparent; }
    .live-scroll:focus-visible { outline: 1px solid #fff; }
    @media (prefers-reduced-motion: no-preference) {
      aside { animation: enter .26s cubic-bezier(.18,.8,.38,1) both; }
      @keyframes enter { from { opacity: 0; transform: translateX(12px); } }
    }
  `);

  function button(label, action, className = '') {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = className;
    node.textContent = label;
    node.addEventListener('click', event => { if (event.isTrusted) action(); });
    return node;
  }

  globalThis.attachFalaLocalSidebar = inCall => {
    const host = document.createElement('div');
    host.id = 'fala-local-meeting-panel';
    host.hidden = true;
    const shadow = host.attachShadow({mode: 'open'});
    shadow.adoptedStyleSheets = [sheet];
    const panel = document.createElement('aside');
    panel.id = 'meeting-panel';
    panel.setAttribute('aria-label', 'Fala Local');
    const header = document.createElement('div');
    header.className = 'header';
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    const title = document.createElement('strong');
    title.textContent = 'Fala Local';
    const stateLabel = document.createElement('p');
    stateLabel.setAttribute('role', 'status');
    stateLabel.textContent = 'Reunião detectada';
    const note = document.createElement('p');
    note.setAttribute('role', 'status');
    note.hidden = true;
    const preview = globalThis.createFalaLivePreview();

    let room = '';
    let visit;
    let checkedAt = 0;
    let missingSince;
    let scheduled = false;
    let status = {};
    let busy = false;
    let collapsed = false;

    function speak(text) {
      note.textContent = text || '';
      note.hidden = !text;
    }

    async function send(type) {
      const response = await chrome.runtime.sendMessage({target: 'meet-sidebar', type});
      if (response?.error) throw new Error(response.error);
      return response || {};
    }

    async function action(type) {
      if (busy) return;
      busy = true;
      primary.disabled = true;
      speak('');
      try {
        await send(type);
        if (type === 'finish') await readStatus();
      } catch (error) {
        speak(error.message || 'A barra não respondeu. Abra a extensão pelo Chrome.');
      } finally {
        busy = false;
        primary.disabled = Boolean(status.stopping);
      }
    }

    function setCollapsed(value, focus = false) {
      collapsed = value;
      panel.hidden = value;
      reopen.hidden = !value;
      reopen.setAttribute('aria-expanded', String(!value));
      if (focus) (value ? reopen : conceal).focus();
      if (!value && focus) readStatus();
    }

    async function starting(visitAtStart) {
      if (!visitAtStart || visitAtStart.started || visitAtStart.starting || !inCall()) return;
      visitAtStart.starting = true;
      try {
        const result = await send('start');
        if (visit !== visitAtStart) return;
        visitAtStart.awaitingMic = Boolean(result.needsMicrophone);
        if (result.recording) {
          visitAtStart.started = true;
          speak('');
          await readStatus();
        } else if (result.needsMicrophone) {
          speak('Autorize o microfone em Dispositivos de áudio da extensão.');
        } else if (result.needsTabPermission) {
          speak('Autorize o áudio desta aba uma vez pelo ícone do Fala Local ou pelo atalho Alt + Shift + Y.');
        }
      } catch (error) {
        if (visit === visitAtStart) speak(error.message);
      } finally {
        visitAtStart.starting = false;
        if (visit === visitAtStart && visitAtStart.retry) {
          visitAtStart.retry = false;
          starting(visitAtStart);
        }
      }
    }

    const primary = button('Finalizar e revisar', () => action('finish'), 'primary');
    primary.hidden = true;
    const conceal = button('Recolher', () => setCollapsed(true, true));
    const reopen = button('Fala Local', () => setCollapsed(false, true), 'toggle');
    reopen.setAttribute('aria-controls', panel.id);
    const audioFrame = document.createElement('iframe');
    audioFrame.className = 'inline-audio';
    audioFrame.id = 'fala-local-audio';
    audioFrame.title = 'Dispositivos de áudio do Fala Local';
    audioFrame.allow = document.featurePolicy?.features().includes('speaker-selection')
      ? 'microphone; speaker-selection' : 'microphone';
    audioFrame.hidden = true;
    const audioSettings = button('Dispositivos de áudio', () => {
      audioFrame.hidden = !audioFrame.hidden;
      if (!audioFrame.hidden && !audioFrame.hasAttribute('src')) {
        audioFrame.src = chrome.runtime.getURL('devices.html?inline=1');
      }
      audioSettings.setAttribute('aria-expanded', String(!audioFrame.hidden));
    }, 'tools');
    audioSettings.setAttribute('aria-expanded', 'false');
    audioSettings.setAttribute('aria-controls', audioFrame.id);
    header.append(mark, title, conceal);
    panel.append(header, stateLabel, primary, audioSettings, audioFrame, note, preview.element);
    shadow.append(reopen, panel);

    async function readStatus() {
      const activeVisit = visit;
      try {
        const result = await send('state');
        if (!visit || visit !== activeVisit) return;
        status = result;
        if (status.recording) {
          visit.started = true;
          speak('');
        }
        stateLabel.textContent = status.recording ? 'Gravação em andamento' :
          visit.started ? 'Gravação finalizada' : 'Reunião detectada';
        primary.textContent = status.stopping ? 'Finalizando…' : 'Finalizar e revisar';
        primary.hidden = !status.recording;
        primary.disabled = busy || Boolean(status.stopping);
        preview.update(status.recording, status.live);
      } catch {
        checkedAt = 0;
      }
    }

    let nextPreloadAt = 0;
    function sync() {
      scheduled = false;
      const path = location.pathname;
      const entered = meetingPath.test(path) && inCall();
      const now = Date.now();
      if (!meetingPath.test(path)) nextPreloadAt = 0;
      if (!entered) {
        if (meetingPath.test(path) && now >= nextPreloadAt && document.visibilityState === 'visible') {
          nextPreloadAt = now + 25_000;
          send('warm-turbo').catch(() => {});
        }
        missingSince ??= now;
        if (room && (!meetingPath.test(path) || path !== room || now - missingSince > 600)) {
          room = '';
          visit = undefined;
          host.hidden = true;
          host.remove();
        }
        return;
      }
      missingSince = undefined;
      if (path !== room) {
        room = path;
        visit = {};
        status = {};
        checkedAt = 0;
        stateLabel.textContent = 'Reunião detectada';
        primary.hidden = true;
        audioFrame.hidden = true;
        audioSettings.setAttribute('aria-expanded', 'false');
        preview.update(false);
        speak('');
        setCollapsed(false);
        starting(visit);
      }
      if (!host.isConnected) document.body.append(host);
      host.hidden = false;
      if (visit.awaitingMic && now - (visit.micCheckAt || 0) > 2500) {
        visit.micCheckAt = now;
        starting(visit);
      }
      if (now - checkedAt >= (status.recording ? 200 : 2300) && (!collapsed || !checkedAt)) {
        checkedAt = now;
        readStatus();
      }
    }

    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      setTimeout(sync, 240);
    });
    observer.observe(document.documentElement, {subtree: true, childList: true, attributes: true,
      attributeFilter: ['aria-label', 'aria-hidden', 'hidden']});
    setInterval(sync, 200);
    sync();
    return () => {
      const current = visit;
      if (current?.starting) current.retry = true;
      else starting(current);
    };
  };
})();
