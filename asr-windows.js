const CORE_SECONDS = 24;
const CONTEXT_SECONDS = 2;

export function speechWindows(spans, duration) {
  const groups = [];
  for (const span of spans) {
    const previous = groups.at(-1);
    if (previous && span.start - previous.end <= 2) {
      const gap = span.start - previous.end;
      if (gap >= 0.16) previous.gaps.push({at: previous.end + gap / 2, gap});
      previous.end = span.end;
    } else {
      groups.push({start: span.start, end: span.end, gaps: []});
    }
  }

  const windows = [];
  for (const {start, end, gaps} of groups) {
    let coreStart = start;
    while (coreStart < end) {
      const limit = coreStart + CORE_SECONDS;
      let coreEnd = Math.min(limit, end);
      if (coreEnd < end) {
        const pause = gaps.filter(({at}) => at >= limit - 4 && at <= limit)
          .sort((a, b) => b.gap - a.gap || b.at - a.at)[0];
        if (pause) coreEnd = pause.at;
      }
      windows.push({
        from: Math.max(0, coreStart - (coreStart === start ? 0.55 : CONTEXT_SECONDS)),
        to: Math.min(duration, coreEnd + (coreEnd === end ? 0.75 : CONTEXT_SECONDS)),
        coreStart,
        coreEnd
      });
      coreStart = coreEnd;
    }
  }
  return windows;
}

const midpoint = word => (word.start + word.end) / 2;
const normalized = word => word.text.toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]/gu, '');

function overlapWords(words, start, end) {
  const items = [];
  for (let index = words.length - 1; index >= 0; index--) {
    const word = words[index];
    const time = midpoint(word);
    if (word.end < start) break;
    if (time >= start && time <= end) items.push({word, index, token: normalized(word), time});
  }
  return items.reverse();
}

function matchingPairs(left, right) {
  const rows = left.length + 1;
  const columns = right.length + 1;
  const scores = Array.from({length: rows}, () => new Float64Array(columns));
  const moves = Array.from({length: rows}, () => new Uint8Array(columns));
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < columns; j++) {
      const a = left[i - 1];
      const b = right[j - 1];
      const drift = Math.abs(a.time - b.time);
      const match = a.token && a.token === b.token && drift <= 0.65
        ? scores[i - 1][j - 1] + 100 - drift
        : -1;
      if (match >= Math.max(scores[i - 1][j], scores[i][j - 1])) {
        scores[i][j] = match;
        moves[i][j] = 1;
      } else if (scores[i - 1][j] >= scores[i][j - 1]) {
        scores[i][j] = scores[i - 1][j];
        moves[i][j] = 2;
      } else {
        scores[i][j] = scores[i][j - 1];
        moves[i][j] = 3;
      }
    }
  }
  const pairs = [];
  let i = left.length;
  let j = right.length;
  while (i && j) {
    if (moves[i][j] === 1) pairs.push({left: left[--i], right: right[--j]});
    else if (moves[i][j] === 2) i--;
    else j--;
  }
  return pairs;
}

function compete(a, b) {
  const intersect = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const short = Math.min(a.end - a.start, b.end - b.start);
  return intersect >= short * 0.22;
}

function recoverNearJoin(result, candidates, seam) {
  for (const word of candidates) {
    if (Math.abs(midpoint(word) - seam) > 0.65) continue;
    if (!result.some(other => compete(word, other))) result.push(word);
  }
  return result.sort((a, b) => a.start - b.start);
}

export function joinWords(left, leftWindow, right, rightWindow) {
  if (!left.length) return right;
  if (!right.length) return left;
  if (leftWindow.to <= rightWindow.from) return [...left, ...right];

  const seam = (leftWindow.coreEnd + rightWindow.coreStart) / 2;
  const areaStart = rightWindow.from - 0.15;
  const areaEnd = leftWindow.to + 0.15;
  const pairs = matchingPairs(overlapWords(left, areaStart, areaEnd), overlapWords(right, areaStart, areaEnd));
  const distance = pair => Math.abs((pair.left.time + pair.right.time) / 2 - seam);
  const anchor = pairs.sort((a, b) => distance(a) - distance(b))[0];
  if (anchor) {
    const a = anchor.left;
    const b = anchor.right;
    const word = distance(anchor) <= 0.65 && leftWindow.to - a.time < b.time - rightWindow.from
      ? {...a.word, start: b.word.start, end: b.word.end}
      : a.word;
    const result = [...left.slice(0, a.index), word, ...right.slice(b.index + 1)];
    const alreadyRepresented = new Set();
    for (const pair of pairs) {
      if (pair.left.index <= a.index) alreadyRepresented.add(pair.right.word);
      if (pair.right.index >= b.index) alreadyRepresented.add(pair.left.word);
    }
    const candidates = [...left.slice(a.index + 1), ...right.slice(0, b.index)]
      .filter(candidate => !alreadyRepresented.has(candidate));
    return recoverNearJoin(result, candidates, seam);
  }

  // Without a reliable word match, keep each core and recover unopposed words close to the join.
  const result = left.filter(word => midpoint(word) <= seam);
  for (const word of right) {
    const time = midpoint(word);
    if (time <= seam) continue;
    const competing = time - seam <= 0.65 ? result.findIndex(other =>
      midpoint(other) <= seam && seam - midpoint(other) <= 0.65 && compete(word, other)) : -1;
    if (competing === -1) result.push(word);
    else if (time - rightWindow.from > leftWindow.to - midpoint(result[competing])) result[competing] = word;
  }
  const candidates = [...left.filter(word => midpoint(word) > seam), ...right.filter(word => midpoint(word) <= seam)];
  return recoverNearJoin(result, candidates, seam);
}
