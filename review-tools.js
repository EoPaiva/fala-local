const normalize = value => String(value ?? '').toLocaleLowerCase('pt-BR').normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function makeHighlightMatcher(terms) {
  const phrases = [...new Set((Array.isArray(terms) ? terms : []).map(normalize).filter(Boolean))];
  return value => {
    if (!phrases.length) return false;
    const text = ` ${normalize(value)} `;
    return phrases.some(phrase => text.includes(` ${phrase} `));
  };
}

export function highlightMode(segment, matches) {
  if (typeof segment.highlighted === 'boolean') return segment.highlighted ? 'manual' : '';
  return matches(segment.text) ? 'automatic' : '';
}

export function readMeetingChat(session) {
  if (!Array.isArray(session?.chat)) return [];
  return session.chat.filter(item => item && typeof item.text === 'string' && item.text.trim() &&
    Number.isFinite(item.at) && item.at >= 0).sort((a, b) => a.at - b.at);
}

export function renderPlainTranscript({session, title, timestamp, includeChat = true}) {
  const segments = Array.isArray(session?.segments) ? session.segments : [];
  const chat = includeChat ? readMeetingChat(session) : [];
  const lines = segments.filter(segment => typeof segment?.text === 'string' && segment.text.trim()).map(segment =>
    `[${timestamp(segment.start)}] ${segment.name || 'A identificar'} — ${segment.text.trim()}`);
  if (chat.length) {
    if (lines.length) lines.push('');
    lines.push('Chat da reunião', ...chat.map(item =>
      `[${timestamp(item.at)}] ${item.name || 'Participante'} — ${item.text.trim()}`));
  }
  return lines.length ? [title, '', ...lines, ''].join('\n') : '';
}

export function safeTranscriptFilename(title) {
  const name = String(title ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-').trim()
    .slice(0, 96).replace(/[ .]+$/g, '');
  const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
  return `${reserved ? '_' : ''}${name || 'Reunião'}.txt`;
}
