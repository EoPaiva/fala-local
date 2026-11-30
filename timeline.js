function overlap(a, b) {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

function speakerAt(word, spans) {
  const duration = word.end - word.start;
  const amounts = new Map();
  for (const span of spans) {
    if (span.start >= word.end) break;
    const amount = overlap(span, word);
    if (!amount) continue;
    for (const speaker of span.speakers) {
      const record = amounts.get(speaker.id) || {...speaker, amount: 0};
      record.amount += amount;
      if (speaker.name) record.name = speaker.name;
      amounts.set(speaker.id, record);
    }
  }
  const [first, second] = [...amounts.values()].sort((a, b) => b.amount - a.amount);
  if (!first?.name || first.amount / duration < 0.56 || (second?.amount || 0) / duration > 0.28) return null;
  return first;
}

export function makeSegments(words, timeline, microphone) {
  const spans = [...timeline, ...microphone].sort((a, b) => a.start - b.start);
  const segments = [];
  let firstSpan = 0;
  for (const word of words) {
    if (!word.text.trim() || word.end <= word.start) continue;
    while (firstSpan < spans.length && spans[firstSpan].end <= word.start) firstSpan++;
    let lastSpan = firstSpan;
    while (lastSpan < spans.length && spans[lastSpan].start < word.end) lastSpan++;
    const speaker = speakerAt(word, spans.slice(firstSpan, lastSpan));
    const previous = segments.at(-1);
    const speakerId = speaker?.id ?? null;
    if (previous && previous.speakerId === speakerId &&
        word.start - previous.end <= 1.1 && word.end - previous.start <= 16) {
      previous.text += /^\s|^[,.;:!?…)]/u.test(word.text) ? word.text : ' ' + word.text;
      previous.end = Math.max(previous.end, word.end);
    } else {
      segments.push({id: segments.length, speakerId, name: speaker?.name || '',
        start: word.start, end: word.end, text: word.text.trim()});
    }
  }
  return segments;
}

export function correctName(segments, segmentId, name, renameSpeaker) {
  const source = segments.find(segment => segment.id === segmentId);
  if (!source) return segments;
  return segments.map(segment => {
    if (segment.id === source.id || (renameSpeaker && source.speakerId && segment.speakerId === source.speakerId)) {
      return {...segment, name};
    }
    return segment;
  });
}
