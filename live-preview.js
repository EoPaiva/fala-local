(() => {
  const font = '13px system-ui, sans-serif';
  const byline = '650 12px system-ui, sans-serif';
  const rowHeight = 19;

  function wrap(context, text, width) {
    const rows = [];
    let row = '';
    for (const word of text.split(/\s+/u)) {
      const joined = row ? row + ' ' + word : word;
      if (context.measureText(joined).width <= width) {
        row = joined;
      } else {
        if (row) rows.push(row);
        row = Array.from(word).slice(0, 140).join('');
        while (row && context.measureText(row).width > width) row = row.slice(0, -1);
        if (row !== word) row = row.slice(0, -1) + '…';
      }
    }
    if (row) rows.push(row);
    return rows;
  }

  globalThis.createFalaLivePreview = () => {
    const element = document.createElement('section');
    element.className = 'live-preview';
    element.hidden = true;
    const title = document.createElement('h2');
    title.textContent = 'Transcrição ao vivo';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const scroll = document.createElement('div');
    scroll.className = 'live-scroll';
    scroll.hidden = true;
    scroll.tabIndex = 0;
    scroll.setAttribute('aria-label', 'Prévia visual das falas recentes');
    const surface = document.createElement('div');
    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    // No transcript strings become nodes, attributes or readable canvases in the Meet DOM.
    surface.attachShadow({mode: 'closed'}).append(canvas);
    scroll.append(surface);
    element.append(title, status, scroll);
    const context = canvas.getContext('2d');
    let segments = [];
    let sequence = -1;
    let followLatest = true;
    let frame;

    function draw() {
      frame = undefined;
      const width = surface.clientWidth;
      if (!context || width < 36 || !segments.length || element.hidden) return;
      const rows = [];
      for (const {name, text} of segments) {
        context.font = byline;
        rows.push(...wrap(context, name || 'A identificar', width - 8).map(value => ({value, speaker: true})));
        context.font = font;
        rows.push(...wrap(context, text, width - 8).map(value => ({value, speaker: false})));
        rows.push(null);
      }
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const height = rows.reduce((total, row) => total + (row ? rowHeight : 6), 2);
      canvas.width = Math.ceil(width * ratio);
      canvas.height = Math.ceil(height * ratio);
      canvas.style.height = height + 'px';
      context.scale(ratio, ratio);
      context.textBaseline = 'top';
      let y = 2;
      for (const row of rows) {
        if (row) {
          context.font = row.speaker ? byline : font;
          context.fillStyle = row.speaker ? '#fff' : '#c9c9c9';
          context.fillText(row.value, 0, y, width - 2);
        }
        y += row ? rowHeight : 6;
      }
      if (followLatest) scroll.scrollTop = scroll.scrollHeight;
    }

    function schedule() {
      frame ??= requestAnimationFrame(draw);
    }

    const resize = new ResizeObserver(schedule);
    resize.observe(surface);
    scroll.addEventListener('scroll', () => {
      followLatest = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 8;
    }, {passive: true});

    return {
      element,
      update(recording, live) {
        element.hidden = !recording;
        if (!recording) {
          segments = [];
          sequence = -1;
          followLatest = true;
          scroll.hidden = true;
          canvas.width = 0;
          return;
        }
        const message = live?.status || 'Preparando o Whisper Turbo local…';
        const queued = live?.queuedSeconds;
        const caption = live?.provisional ? ' · Prévia da fala' : '';
        const statusText = (queued >= 12 ? `${message} ${queued} s de áudio na fila.` : message) + caption;
        if (status.textContent !== statusText) status.textContent = statusText;
        if (!Array.isArray(live?.segments) || sequence === live.sequence) return;
        sequence = live.sequence;
        segments = live.segments;
        scroll.hidden = !segments.length;
        schedule();
      }
    };
  };
})();
