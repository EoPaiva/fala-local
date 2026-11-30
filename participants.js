import {SAMPLE_RATE} from './db.js';

const shades = ['#f4f4f4', '#aaa', '#727272', '#535353', '#414141', '#2c2c2c'];
const secondsFormat = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 0});

export function summarizeSpeakers(session) {
  const max = (session.samples || 0) / SAMPLE_RATE;
  const speakers = new Map();
  const chosenNames = new Map(session.segments.filter(item => item.speakerId && item.name)
    .map(item => [item.speakerId, item.name]));
  for (const span of [...(session.timeline || []), ...(session.microphone || [])]) {
    if (span.speakers?.length !== 1) continue;
    const [person] = span.speakers;
    const name = chosenNames.get(person.id) || person.name;
    const start = Math.max(0, span.start);
    const end = Math.min(max, span.end);
    if (!person.id || !name || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    if (!speakers.has(person.id)) speakers.set(person.id, {name, ranges: []});
    speakers.get(person.id).ranges.push([start, end]);
  }
  return [...speakers.values()].map(({name, ranges}) => {
    let edge = 0;
    let seconds = 0;
    for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
      seconds += Math.max(0, end - Math.max(edge, start));
      edge = Math.max(edge, end);
    }
    return {name, seconds};
  }).filter(item => item.seconds > 0).sort((a, b) => b.seconds - a.seconds);
}

function displayTime(seconds) {
  const rounded = Math.max(1, Math.round(seconds));
  return rounded < 60 ? secondsFormat.format(rounded) + ' s' :
    secondsFormat.format(Math.floor(rounded / 60)) + ' min ' + (rounded % 60) + ' s';
}

export function renderSpeakerStats(host, session) {
  const people = summarizeSpeakers(session);
  const open = host.querySelector('details')?.open;
  host.hidden = !people.length;
  host.replaceChildren();
  if (!people.length) return;
  const total = people.reduce((sum, item) => sum + item.seconds, 0);
  const panel = document.createElement('details');
  panel.open = open ?? true;
  const title = document.createElement('summary');
  title.textContent = 'Participantes · ' + people.length;
  const chart = document.createElement('div');
  chart.className = 'speaker-chart';
  chart.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.textContent = displayTime(total);
  chart.append(label);
  const list = document.createElement('ul');
  const stops = [];
  let lower = 0;
  people.forEach((person, index) => {
    const fraction = person.seconds / total;
    const upper = index === people.length - 1 ? 100 : lower + fraction * 100;
    const shade = shades[index % shades.length];
    stops.push(`${shade} ${lower}% ${upper}%`);
    lower = upper;
    const row = document.createElement('li');
    row.style.setProperty('--person', shade);
    const name = document.createElement('span');
    name.textContent = person.name;
    const detail = document.createElement('small');
    detail.textContent = displayTime(person.seconds) + ' · ' + Math.round(fraction * 100) + '%';
    row.append(name, detail);
    list.append(row);
  });
  chart.style.background = 'conic-gradient(' + stops.join(', ') + ')';
  const note = document.createElement('p');
  note.textContent = 'Tempo de fala identificado. Sobreposições podem contar para mais de uma pessoa.';
  panel.append(title, chart, list, note);
  host.append(panel);
}
